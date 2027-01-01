const { pidOf } = require("./roomUtils");
const { socketsIn } = require("./roomMembership");
const { isPlayerInGracePeriod } = require("./disconnect.game");
const { maxPlayersFor } = require("../../utils/constants");

// Whether a player still has their seat: here, briefly offline, or the host. Leavers stay in `players` but free it.
const seatHolder = (io, room) => {
  const here = new Set(socketsIn(io, room.roomId).filter((s) => !s.isSpectator).map((s) => s.playerId));
  return (p) => {
    const id = pidOf(p);
    if (!id) return false;
    return here.has(id) || isPlayerInGracePeriod(id, room.roomId) || (!room.isQuickPlay && room.host === id);
  };
};

// Makes sure one more player fits, dropping a leaver if needed. Mutates only; false when every seat is held.
const freeSeat = (io, room) => {
  if (room.players.length < maxPlayersFor(room)) return true;
  const holds = seatHolder(io, room);
  const gone = room.players.find((p) => !holds(p));
  if (!gone) return false;
  const goneId = pidOf(gone);
  room.players = room.players.filter((p) => p !== gone);
  room.rematchAccepted = room.rematchAccepted.filter((id) => id !== goneId);
  return true;
};

const watcherSockets = (io, roomId) => socketsIn(io, roomId).filter((s) => s.isSpectator && s.playerId);

module.exports = { seatHolder, freeSeat, watcherSockets };
