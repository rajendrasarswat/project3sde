/**
 * Temporary seat holds in Redis.
 *
 * Per show:
 *   <p>:holds:<showId>   HASH  seat -> "<userId>|<expiresAtMs>"   seats someone is checking out
 *   <p>:booked:<showId>  SET   confirmed seats (a fast copy of MongoDB; "~" marks it as loaded)
 *   <p>:active           SET   shows that currently have holds (what the sweeper scans)
 *
 * Every operation is one Lua script, so "check every seat is free, then take them all" happens
 * atomically on the Redis server: two users clicking the same seat at the same millisecond can
 * never both get it, across any number of API instances. Holds are all-or-nothing.
 *
 * A user's holds on a show share one deadline, set by their first seat. Adding seats doesn't
 * extend it, so nobody can keep seats forever by clicking.
 */

const HOLD = `
local now = tonumber(ARGV[1])
local ttl = tonumber(ARGV[2])
local user = ARGV[3]
local max = tonumber(ARGV[4])
local show = ARGV[5]

local holder = {}
local mine = 0
local myExp = nil
local all = redis.call('HGETALL', KEYS[1])
for i = 1, #all, 2 do
  local seat, v = all[i], all[i + 1]
  local sep = string.find(v, '|', 1, true)
  local u = string.sub(v, 1, sep - 1)
  local exp = tonumber(string.sub(v, sep + 1))
  if exp <= now then
    redis.call('HDEL', KEYS[1], seat)
  else
    holder[seat] = u
    if u == user then
      mine = mine + 1
      if myExp == nil or exp < myExp then myExp = exp end
    end
  end
end

local conflicts = {}
local new = 0
for i = 6, #ARGV do
  local seat = ARGV[i]
  if redis.call('SISMEMBER', KEYS[2], seat) == 1 then
    table.insert(conflicts, seat)
  elseif holder[seat] and holder[seat] ~= user then
    table.insert(conflicts, seat)
  elseif not holder[seat] then
    new = new + 1
  end
end
if #conflicts > 0 then return { 0, conflicts } end
if mine + new > max then return { -1, {} } end

local exp = myExp or (now + ttl)
for i = 6, #ARGV do
  redis.call('HSET', KEYS[1], ARGV[i], user .. '|' .. exp)
end
redis.call('PEXPIRE', KEYS[1], ttl + 60000)
redis.call('SADD', KEYS[3], show)
return { 1, { tostring(exp) } }
`;

const RELEASE = `
local released = {}
for i = 2, #ARGV do
  local v = redis.call('HGET', KEYS[1], ARGV[i])
  if v and string.sub(v, 1, string.len(ARGV[1]) + 1) == ARGV[1] .. '|' then
    redis.call('HDEL', KEYS[1], ARGV[i])
    table.insert(released, ARGV[i])
  end
end
return released
`;

// Returns the seats that are NOT currently held by this user (empty list = all good).
const VERIFY = `
local now = tonumber(ARGV[1])
local bad = {}
for i = 3, #ARGV do
  local v = redis.call('HGET', KEYS[1], ARGV[i])
  local ok = false
  if v then
    local sep = string.find(v, '|', 1, true)
    ok = string.sub(v, 1, sep - 1) == ARGV[2] and tonumber(string.sub(v, sep + 1)) > now
  end
  if not ok then table.insert(bad, ARGV[i]) end
end
return bad
`;

// After a booking is saved: drop the holds and mark seats booked (only if the set is loaded;
// otherwise the next load reads them from MongoDB, which already has them).
const COMMIT = `
for i = 1, #ARGV do redis.call('HDEL', KEYS[1], ARGV[i]) end
if redis.call('EXISTS', KEYS[2]) == 1 then
  for i = 1, #ARGV do redis.call('SADD', KEYS[2], ARGV[i]) end
end
return 1
`;

const UNBOOK = `
for i = 1, #ARGV do redis.call('SREM', KEYS[1], ARGV[i]) end
return 1
`;

const SWEEP = `
local now = tonumber(ARGV[1])
local expired = {}
local all = redis.call('HGETALL', KEYS[1])
for i = 1, #all, 2 do
  local v = all[i + 1]
  local exp = tonumber(string.sub(v, string.find(v, '|', 1, true) + 1))
  if exp <= now then
    redis.call('HDEL', KEYS[1], all[i])
    table.insert(expired, all[i])
  end
end
if redis.call('HLEN', KEYS[1]) == 0 then redis.call('SREM', KEYS[2], ARGV[2]) end
return expired
`;

export class HoldError extends Error {
  constructor(status, message, seats = []) {
    super(message);
    this.status = status;
    this.seats = seats;
  }
}

/**
 * redis:      ioredis client
 * loadBooked: (showId) => Promise<string[]> confirmed seats from MongoDB (fills the cache on a miss)
 */
export function createSeatHolds({ redis, prefix, ttlMs, maxPerUser, loadBooked, now = () => Date.now() }) {
  const scripts = { holdSeats: HOLD, releaseSeats: RELEASE, verifySeats: VERIFY, commitSeats: COMMIT, unbookSeats: UNBOOK, sweepSeats: SWEEP };
  const keysFor = { holdSeats: 3, releaseSeats: 1, verifySeats: 1, commitSeats: 2, unbookSeats: 1, sweepSeats: 2 };
  for (const [name, lua] of Object.entries(scripts)) {
    if (!redis[name]) redis.defineCommand(name, { numberOfKeys: keysFor[name], lua });
  }

  const k = {
    holds: (showId) => `${prefix}:holds:${showId}`,
    booked: (showId) => `${prefix}:booked:${showId}`,
    active: `${prefix}:active`,
  };

  async function ensureBookedLoaded(showId) {
    if (await redis.exists(k.booked(showId))) return;
    const seats = await loadBooked(showId);
    await redis.sadd(k.booked(showId), '~', ...seats);
  }

  return {
    keys: k,

    async hold(showId, userId, seats) {
      await ensureBookedLoaded(showId);
      const [status, data] = await redis.holdSeats(
        k.holds(showId),
        k.booked(showId),
        k.active,
        now(),
        ttlMs,
        userId,
        maxPerUser,
        showId,
        ...seats,
      );
      if (status === 0) throw new HoldError(409, 'Some seats were just taken', data);
      if (status === -1) throw new HoldError(400, `You can hold at most ${maxPerUser} seats`);
      return { seats, expiresAt: Number(data[0]) };
    },

    async release(showId, userId, seats) {
      return redis.releaseSeats(k.holds(showId), userId, ...seats);
    },

    async verify(showId, userId, seats) {
      return redis.verifySeats(k.holds(showId), now(), userId, ...seats);
    },

    async commit(showId, seats) {
      await redis.commitSeats(k.holds(showId), k.booked(showId), ...seats);
    },

    async unbook(showId, seats) {
      await redis.unbookSeats(k.booked(showId), ...seats);
    },

    /** Current seat map: booked seats plus live holds (expired ones are filtered out). */
    async snapshot(showId) {
      await ensureBookedLoaded(showId);
      const [booked, holds] = await Promise.all([redis.smembers(k.booked(showId)), redis.hgetall(k.holds(showId))]);
      const t = now();
      const held = {};
      for (const [seat, v] of Object.entries(holds)) {
        const [userId, exp] = v.split('|');
        if (Number(exp) > t) held[seat] = { userId, expiresAt: Number(exp) };
      }
      return { booked: booked.filter((s) => s !== '~'), held };
    },

    /** Removes expired holds from every active show; returns { showId: [seats] } that were freed. */
    async sweep() {
      const shows = await redis.smembers(k.active);
      const freed = {};
      for (const showId of shows) {
        const seats = await redis.sweepSeats(k.holds(showId), k.active, now(), showId);
        if (seats.length) freed[showId] = seats;
      }
      return freed;
    },
  };
}
