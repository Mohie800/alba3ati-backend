// Runs a socket's room changes (create, join, leave, disconnect) one at a time, in order.
// Taps made offline all arrive at once; in parallel, each would seat the player in another room.
const inRoomQueue = (socket, fn) => {
  socket.roomQueue = (socket.roomQueue || Promise.resolve())
    .then(fn)
    .catch((err) => console.error("[roomQueue]", err));
  return socket.roomQueue;
};

module.exports = { inRoomQueue };
