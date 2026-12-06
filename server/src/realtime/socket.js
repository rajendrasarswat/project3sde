import { Server } from 'socket.io';

/**
 * Live seat map. Anyone viewing a show joins the room `show:<id>` and receives:
 *   seats:held      { showId, seats }   someone started checking out these seats
 *   seats:released  { showId, seats }   a hold was released, expired, or a booking was cancelled
 *   seats:booked    { showId, seats }   seats were sold
 *
 * Holds and bookings go through the REST API (authenticated, validated); sockets only push
 * changes, so watching a show needs no login. With the Redis adapter, an event raised on any
 * instance reaches viewers connected to every instance.
 */
export function attachRealtime(httpServer, { adapter, corsOrigin } = {}) {
  const io = new Server(httpServer, {
    cors: corsOrigin ? { origin: corsOrigin, credentials: true } : undefined,
  });
  if (adapter) io.adapter(adapter);

  io.on('connection', (socket) => {
    socket.on('show:watch', (showId) => {
      if (typeof showId !== 'string' || !/^[a-f0-9]{24}$/.test(showId)) return;
      for (const room of socket.rooms) if (room.startsWith('show:')) socket.leave(room);
      socket.join(`show:${showId}`);
    });
    socket.on('show:unwatch', (showId) => socket.leave(`show:${showId}`));
  });

  const notify = (showId, event, payload) => io.to(`show:${showId}`).emit(event, { showId, ...payload });
  return { io, notify };
}
