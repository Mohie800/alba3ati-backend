const { pidOf } = require("./roomUtils");
const { socketsIn, getPlayerSockets } = require("./roomMembership");
const { getBlockPartners } = require("../services/friendship.service");

/**
 * The host is gone: hands the room to the next player who is here. Mutates only; the caller
 * saves, then calls announceHost. False when nobody is left to take it.
 */
const passHost = async (io, room) => {
  const here = new Set(socketsIn(io, room.roomId).filter((s) => !s.isSpectator).map((s) => s.playerId));
  const ids = room.players.map(pidOf).filter((id) => id && id !== room.host && here.has(id));
  if (!ids.length) return false;

  // People already staying for the next game first, those waiting for a second room last.
  const rank = (id) => (room.rematchAccepted.includes(id) ? 0 : room.secondRoomIds.includes(id) ? 2 : 1);
  ids.sort((a, b) => rank(a) - rank(b));

  // A host's blocks keep people out of the next game, so prefer someone without any here.
  let next = ids[0];
  for (const id of ids) {
    const partners = await getBlockPartners(id);
    if (!ids.some((other) => partners.has(other))) {
      next = id;
      break;
    }
  }

  room.host = next;
  room.secondRoomIds = room.secondRoomIds.filter((id) => id !== next);
  if (room.gamePhase === "rematch" && !room.rematchAccepted.includes(next)) room.rematchAccepted.push(next);
  return true;
};

const announceHost = (io, room) => io.to(room.roomId).emit("hostMigrated", { newHostId: room.host, room });

const hostIsHere = (io, room) => getPlayerSockets(io, room.roomId, room.host).length > 0;

module.exports = { passHost, announceHost, hostIsHere };
