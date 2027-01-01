const { actorOf } = require("../middleware/userAuth");
const Room = require("../models/room.model");
const {
  startGracePeriod,
  cancelGracePeriod,
  handleGracePeriodExpiry,
  clearAllGracePeriodsForRoom,
  startWaitingGracePeriod,
  cancelWaitingGracePeriod,
} = require("../game/disconnect.game");
const { cancelTimer } = require("../game/timer.game");
const { handleQuickPlayLeave } = require("../game/quickPlay.game");
const { QUICK_PLAY_GRACE_PERIOD } = require("../../utils/constants");
const { clearRematchTimer } = require("../game/rematch.game");
const { releaseColors } = require("../game/hella/colors.game");
const { withRoomLock } = require("../game/roomLock");
const { PLAYER_POPULATE, pidOf, findPlayer } = require("../game/roomUtils");
const { getActiveRooms, broadcastRoomsUpdate } = require("../game/roomsList");
const { maybeNotifyGameForming } = require("../services/gameFormingPush.service");
const {
  getPlayerSocketCount,
  getPlayerSockets,
  unseatSocket,
} = require("../game/roomMembership");
const { recordLeave } = require("../services/leaveWait.service");
const { leaveChat } = require("../services/chat.service");
const presence = require("../services/presence.service");
const { seatFreed } = require("../game/rematch.game");
const { passHost, announceHost } = require("../game/host.game");
const { refreshSecondRoom } = require("../game/secondRoom.game");

const setActivePlayers = (roomId, count) =>
  Room.updateOne({ roomId }, { $set: { activePlayers: count } });

// A dropped connection keeps the watcher's place in line; leaving on purpose gives it up.
const leaveSpectator = (io, socket, roomId, userId, intentional = true) => {
  socket.leave(roomId);
  leaveChat(io, socket, roomId);
  if (!userId) return Promise.resolve();
  return withRoomLock(roomId, async () => {
    try {
      const updated = await Room.findOneAndUpdate(
        { roomId },
        {
          $pull: {
            spectators: { user: userId },
            ...(intentional && { rematchQueue: userId, secondRoomIds: userId }),
          },
        },
        { new: true },
      );
      if (updated) {
        io.to(roomId).emit("spectatorCountChanged", {
          roomId,
          count: updated.spectators.length,
        });
        await refreshSecondRoom(io, roomId);
      }
    } catch (err) {
      console.error("[leaveSpectator] error:", err);
    }
  });
};

const endRoom = async (io, room, { notify = true } = {}) => {
  const roomId = room.roomId;
  clearRematchTimer(roomId);
  clearAllGracePeriodsForRoom(roomId);
  cancelTimer(roomId);
  room.status = "ended";
  room.activePlayers = 0;
  await room.save();
  if (notify) io.to(roomId).emit("roomClosed");
  broadcastRoomsUpdate(io);
};

// All leave paths for a player, serialized per room.
// quit: they pressed "leave" and confirmed, so it can cost them a wait (leaveWait.service.js).
const leaveRoom = (io, socket, roomId, playerId, intentional = false, quit = false) => {
  socket.leave(roomId);
  leaveChat(io, socket, roomId);
  return withRoomLock(roomId, () =>
    leaveRoomLocked(io, roomId, playerId ? String(playerId) : null, intentional, quit),
  );
};

const leaveRoomLocked = async (io, roomId, playerId, intentional, quit = false) => {
  const count = getPlayerSocketCount(io, roomId);

  // Still connected on another socket: a dropped duplicate isn't a leave.
  if (!intentional && playerId && getPlayerSockets(io, roomId, playerId).length) {
    await setActivePlayers(roomId, count);
    return;
  }

  const room = await Room.findOne({ roomId }).populate(PLAYER_POPULATE);
  if (!room || room.status === "ended") return;
  let newHost = false;

  if (room.status === "waiting") {
    // Quick play rooms: no host privileges
    if (room.isQuickPlay) {
      if (playerId && intentional) {
        await handleQuickPlayLeave(io, roomId, playerId);
      } else if (playerId) {
        startWaitingGracePeriod(io, roomId, playerId, QUICK_PLAY_GRACE_PERIOD);
        await setActivePlayers(roomId, count);
      }
      return;
    }

    if (playerId && !intentional) {
      // Unintentional disconnect: give the player time to reconnect
      startWaitingGracePeriod(io, roomId, playerId);
      await setActivePlayers(roomId, count);
      if (room.isPublic) broadcastRoomsUpdate(io);
      return;
    }

    if (playerId) {
      // The next player takes over; the room ends only when nobody is left.
      if (room.host === playerId) {
        newHost = await passHost(io, room);
        if (!newHost) return endRoom(io, room);
      }
      room.players = room.players.filter((p) => pidOf(p) !== playerId);
    }
  } else if (room.status === "playing" && playerId) {
    const isPostGame =
      room.gamePhase === "gameOver" || room.gamePhase === "rematch";

    if (intentional && isPostGame) {
      if (room.host === playerId && !room.isQuickPlay) {
        newHost = await passHost(io, room);
        if (!newHost) return endRoom(io, room);
      }
      // Their seat goes to a waiting watcher, their colour to whoever wants it.
      releaseColors(room.players.filter((p) => pidOf(p) === playerId));
      room.rematchAccepted = room.rematchAccepted.filter((id) => id !== playerId);
      room.secondRoomIds = room.secondRoomIds.filter((id) => id !== playerId);
    } else if (intentional) {
      // Intentional mid-game leave (player went home): no reconnect window.
      cancelGracePeriod(io, roomId, playerId);
      await setActivePlayers(roomId, count);
      if (quit && room.mode === "hella" && findPlayer(room, playerId)?.status === "alive") {
        await recordLeave(playerId).catch((err) => console.error("[leaveWait] not saved:", err));
      }
      await handleGracePeriodExpiry(io, roomId, playerId);
      return;
    } else {
      // Unintentional disconnect: give the player a window to reconnect.
      const graceDuration = room.isQuickPlay ? QUICK_PLAY_GRACE_PERIOD : undefined;
      startGracePeriod(io, roomId, playerId, graceDuration);
    }
  }

  room.activePlayers = count;

  // An empty room ends right away only when people left on purpose (or the
  // game is over). Mid-game disconnects keep it alive for the grace period;
  // the stale-room sweep ends it if nobody comes back.
  const isPostGame = room.gamePhase === "gameOver" || room.gamePhase === "rematch";
  if (count === 0 && (intentional || isPostGame || room.status === "waiting")) {
    await endRoom(io, room, { notify: false });
    return;
  }

  await room.save();
  // Notify remaining players so their UI updates
  if (newHost) announceHost(io, room);
  else io.to(roomId).emit("playerLeft", room);
  if (room.status === "waiting" && room.isPublic) broadcastRoomsUpdate(io);
  if (room.status !== "playing") return;
  if (isPostGame && intentional) await seatFreed(io, room);
  else await refreshSecondRoom(io, roomId);
};

// Leave whatever room this socket is seated in, the same way "home" does.
const leaveCurrentRoom = async (io, socket) => {
  const roomId = socket.gameRoomId;
  if (!roomId) return;
  const wasSpectator = socket.isSpectator;
  socket.gameRoomId = null;
  socket.isSpectator = false;
  presence.refreshSocket(socket);
  if (wasSpectator) await leaveSpectator(io, socket, roomId, socket.playerId);
  else await leaveRoom(io, socket, roomId, socket.playerId, true);
};

// Account deletion: take the user out of every active room first, while their
// User doc still exists (afterwards populate yields null and they can't be
// matched). Same outcome as leaving on purpose.
const removeUserFromActiveRooms = async (io, userId) => {
  const id = String(userId);
  const rooms = await Room.find(
    { status: { $in: ["waiting", "playing"] }, "players.player": id },
    "roomId",
  ).lean();
  for (const { roomId } of rooms) {
    try {
      await withRoomLock(roomId, async () => {
        if (io) {
          for (const s of getPlayerSockets(io, roomId, id)) unseatSocket(s);
        }
        await leaveRoomLocked(io, roomId, id, true);
      });
    } catch (err) {
      console.error(`[removeUserFromActiveRooms] ${roomId}:`, err);
    }
  }
};

const publicRoom = (io, socket, { roomId, isPublic } = {}) => {
  if (!roomId) return;
  return withRoomLock(roomId, async () => {
    try {
      // Only the host may change it (when the server knows who this socket is).
      const actor = actorOf(socket);
      const room = await Room.findOneAndUpdate(
        actor ? { roomId, host: actor } : { roomId },
        { isPublic: !isPublic },
        { new: true },
      ).populate(PLAYER_POPULATE);
      if (!room) {
        return socket.emit("roomNotFound", { message: "Room not found" });
      }
      socket.emit("roomUpdated", room);
      broadcastRoomsUpdate(io);
      maybeNotifyGameForming(room);
    } catch (error) {
      console.error("Error updating room status:", error);
    }
  });
};

module.exports = {
  getActiveRooms,
  leaveRoom,
  leaveCurrentRoom,
  publicRoom,
  leaveSpectator,
  removeUserFromActiveRooms,
  getPlayerSocketCount,
};
