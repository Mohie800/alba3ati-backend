const Room = require("../models/room.model");
const {
  cancelTimer,
  setPhase,
  startPhaseTimer,
  getRemainingTime,
  getTimerPhase,
} = require("./timer.game");
const { withRoomLock } = require("./roomLock");
const { PLAYER_POPULATE, pidOf, hasPlayer } = require("./roomUtils");
const { seatSocket, getPlayerSockets, socketsIn } = require("./roomMembership");
const { freeSeat, watcherSockets } = require("./seats.game");
const { refreshSecondRoom } = require("./secondRoom.game");
const { refusal } = require("../services/leaveWait.service");
const { maintenanceFor, refuseForMaintenance } = require("../services/maintenance.service");
const { markDealt } = require("./gameRecord.game");
const { releaseColors, reclaimColors } = require("./hella/colors.game");
const { clearAllGracePeriodsForRoom } = require("./disconnect.game");
const { getBlockedIds } = require("../services/friendship.service");
const {
  calculateRandomDistribution,
} = require("../../utils/randomDistribution");
const {
  ROUND_TIME,
  QUICK_PLAY_DISCUSSION_TIME,
  QUICK_PLAY_MIN_PLAYERS,
  maxPlayersFor,
  REMATCH_TIME,
} = require("../../utils/constants");

// Dev account that can start games below the minimum (mirrors startGame).
const DEV_HOST_ID = "69c9ab1a6631e3885a13ed49";

/**
 * Whether `count` players is enough to (re)start a game in this room.
 * Mirrors the guards used on a fresh start: quick play needs
 * QUICK_PLAY_MIN_PLAYERS, regular rooms need >4 (the dev host can bypass).
 */
const hasEnoughPlayers = (room, count) => {
  if (room.isQuickPlay) return count >= QUICK_PLAY_MIN_PLAYERS;
  if (room.host?.toString() === DEV_HOST_ID) return true;
  return count > 4;
};

// Players the host blocked stay out of the next game. Quick play has no real host.
const blockedByHost = (room) => getBlockedIds(room.isQuickPlay ? null : room.host);
const HOST_BLOCKED = { message: "صاحب الغرفة حاظرك، ما بتقدر تدخل الجولة الجاية." };

// Accepted, still connected and not blocked by the host.
const getEligibleIds = async (io, room) => {
  const connected = getConnectedPlayerIds(io, room.roomId);
  const blocked = await blockedByHost(room);
  return room.rematchAccepted.filter((id) => connected.has(id) && !blocked.has(String(id)));
};

const lockedByRoom = (fn) => (io, socket, arg) => {
  const roomId = arg && arg.roomId;
  if (!roomId) return;
  return withRoomLock(roomId, () => fn(io, socket, arg));
};

/**
 * Host initiates rematch. Transitions game to "rematch" phase.
 */
const startRematch = lockedByRoom(async (io, socket, { roomId }) => {
  try {
    if (socket.gameRoomId !== roomId) return;

    const room = await Room.findOne({ roomId }).populate(PLAYER_POPULATE);
    if (!room || room.status !== "playing") return;
    // Under the room lock a second start (two players tapping at once) sees
    // "rematch" here and stops, so only one countdown can ever exist.
    if (room.gamePhase !== "gameOver") return;

    // Verify the player is actually in this room
    if (!hasPlayer(room, socket.playerId)) return;

    // Only host can start rematch (in quick play, anyone can)
    if (!room.isQuickPlay && room.host !== socket.playerId) return;
    if (await refuseForMaintenance(socket, socket.playerId)) return;

    setPhase(room, "rematch", REMATCH_TIME);
    room.rematchAccepted = [socket.playerId]; // Host auto-accepts
    room.rematchQueue = [];
    releaseColors(room.players.filter((p) => p.leftMidGame && pidOf(p) !== socket.playerId));
    const wasWaiting = room.secondRoomIds.includes(socket.playerId);
    room.secondRoomIds = room.secondRoomIds.filter((id) => id !== socket.playerId);
    await room.save();

    io.to(roomId).emit("rematchStarted", {
      room,
      acceptedIds: room.rematchAccepted,
    });

    // The phase timer runs rematchTimeout at the deadline (also after a restart).
    startPhaseTimer(io, room);
    if (wasWaiting) await refreshSecondRoom(io, roomId);
  } catch (error) {
    console.error("[Rematch] Error starting rematch:", error);
  }
});

/**
 * Player accepts rematch.
 */
const acceptRematch = lockedByRoom(async (io, socket, { roomId }) => {
  try {
    if (socket.gameRoomId !== roomId) return;

    const room = await Room.findOne({ roomId }).populate(PLAYER_POPULATE);
    if (!room || room.gamePhase !== "rematch") return;

    const playerId = socket.playerId;
    if (!playerId) return;

    if (!hasPlayer(room, playerId)) return;

    // Idempotent
    if (room.rematchAccepted.includes(playerId)) return;
    if (await refuseForMaintenance(socket, playerId)) return;

    if ((await blockedByHost(room)).has(playerId)) {
      socket.emit("rematchError", HOST_BLOCKED);
      return;
    }

    room.rematchAccepted.push(playerId);
    reclaimColors(room.players.filter((p) => pidOf(p) === playerId));
    const wasWaiting = room.secondRoomIds.includes(playerId);
    room.secondRoomIds = room.secondRoomIds.filter((id) => id !== playerId);
    await room.save();

    io.to(roomId).emit("rematchUpdate", {
      acceptedIds: room.rematchAccepted,
      room,
    });
    if (wasWaiting) await refreshSecondRoom(io, roomId);
  } catch (error) {
    console.error("[Rematch] Error accepting rematch:", error);
  }
});

/**
 * Spectator opts into the rematch and becomes a player.
 *
 * Converts the caller from a spectator (lives in `room.spectators`, listen-only)
 * into a real player (in `room.players`) who auto-accepts the rematch. Once in
 * `room.players` + `rematchAccepted` with a live socket, the existing
 * begin/timeout logic includes them with no further changes. With every seat
 * held they queue instead, and get the first one that frees up.
 *
 * Returns the joined userId on success, otherwise undefined.
 */
const joinRematch = lockedByRoom(async (io, socket, { roomId }) => {
  try {
    if (socket.gameRoomId !== roomId) return;

    const userId = socket.playerId; // spectators have playerId set
    if (!userId || !socket.isSpectator) return;

    const room = await Room.findOne({ roomId }).populate(PLAYER_POPULATE);
    if (!room || room.gamePhase !== "rematch") return;

    // Already a player? nothing to do.
    if (hasPlayer(room, userId)) return;
    if (await refuseForMaintenance(socket, userId)) return;

    if ((await blockedByHost(room)).has(userId)) {
      socket.emit("rematchError", HOST_BLOCKED);
      return;
    }

    const wait = await refusal(userId);
    if (wait) {
      socket.emit("rematchError", wait);
      return;
    }

    if (!freeSeat(io, room)) {
      if (!room.rematchQueue.includes(userId)) {
        room.rematchQueue.push(userId);
        await room.save();
      }
      io.to(roomId).emit("rematchUpdate", { acceptedIds: room.rematchAccepted, room });
      return;
    }

    await seatWatchers(io, room, [userId]);
    await refreshSecondRoom(io, roomId);
    return userId;
  } catch (error) {
    console.error("[Rematch] Error joining rematch:", error);
  }
});

// Gives people a seat in the rematch, as if they accepted it. The caller made sure they fit.
const seatWatchers = async (io, room, userIds) => {
  const { roomId } = room;
  const seated = (id) => userIds.includes(String(id));
  room.spectators = room.spectators.filter((s) => !seated(s.user));
  room.rematchQueue = room.rematchQueue.filter((id) => !seated(id));
  room.secondRoomIds = room.secondRoomIds.filter((id) => !seated(id));
  for (const id of userIds) {
    room.players.push({ player: id });
    if (!room.rematchAccepted.includes(id)) room.rematchAccepted.push(id);
  }
  await room.save();
  await room.populate(PLAYER_POPULATE);

  const joined = [];
  for (const id of userIds) {
    const socket = watcherSockets(io, roomId).filter((s) => s.playerId === id).pop();
    if (!socket) continue;
    // Out of read-only spectator mode; also counted in activePlayers/presence.
    await seatSocket(io, socket, roomId, id);
    joined.push(socket);
  }
  // Flips the client out of spectator mode (it asks for a LiveKit token with publish rights).
  // Before the room update: a watcher no longer in the queue would be asked again.
  for (const socket of joined) socket.emit("rematchJoined", { room });
  io.to(roomId).emit("rematchUpdate", { acceptedIds: room.rematchAccepted, room });
  io.to(roomId).emit("spectatorCountChanged", { roomId, count: room.spectators.length });
};

// Queued watchers who are still here and not blocked by the host, in order.
const waitingWatchers = async (io, room) => {
  if (!room.rematchQueue.length) return [];
  const here = new Set(watcherSockets(io, room.roomId).map((s) => s.playerId));
  const blocked = await blockedByHost(room);
  return room.rematchQueue.filter((id) => here.has(id) && !blocked.has(id) && !hasPlayer(room, id));
};

/** A seat may have freed up after the game: the first in line takes it. Under the room lock, on a saved room. */
const seatFreed = async (io, room) => {
  if (room.gamePhase === "rematch") {
    io.to(room.roomId).emit("rematchUpdate", { acceptedIds: room.rematchAccepted, room });
    for (const id of await waitingWatchers(io, room)) {
      if (!freeSeat(io, room)) break;
      await seatWatchers(io, room, [id]);
    }
  }
  await refreshSecondRoom(io, room.roomId);
};

/**
 * Get connected (non-spectator) player IDs in a socket room.
 */
const getConnectedPlayerIds = (io, roomId) => {
  const socketsInRoom = io.sockets.adapter.rooms.get(roomId);
  const connectedIds = new Set();
  if (socketsInRoom) {
    for (const sid of socketsInRoom) {
      const s = io.sockets.sockets.get(sid);
      if (s?.playerId && !s.isSpectator) connectedIds.add(s.playerId);
    }
  }
  return connectedIds;
};

/**
 * Host begins the new game with accepted players.
 */
const beginRematch = lockedByRoom(async (io, socket, { roomId }) => {
  try {
    if (socket.gameRoomId !== roomId) return;

    const room = await Room.findOne({ roomId }).populate(PLAYER_POPULATE);
    if (!room || room.status !== "playing" || room.gamePhase !== "rematch") return;
    if (!room.isQuickPlay && room.host !== socket.playerId) return;
    // In quick play, only the player who started rematch (first in acceptedIds) can begin
    if (room.isQuickPlay && room.rematchAccepted[0] !== socket.playerId) return;
    if (await refuseForMaintenance(socket, socket.playerId)) return;

    const eligibleIds = await getEligibleIds(io, room);
    const queued = await queuedFor(io, room, eligibleIds);

    if (!hasEnoughPlayers(room, eligibleIds.length + queued.length)) {
      socket.emit("rematchError", { message: "عدد اللاعبين غير كافي" });
      return;
    }

    await launchRematch(io, room, eligibleIds, queued);
  } catch (error) {
    console.error("[Rematch] Error beginning rematch:", error);
  }
});

// Starts the next game with `eligibleIds`. The rematch timer is cleared only
// after the new state is saved, so a failed save can't strand the room.
const launchRematch = async (io, room, eligibleIds, queued) => {
  const roomId = room.roomId;
  room.players = room.players.filter((p) => eligibleIds.includes(pidOf(p)));
  if (queued.length) await seatWatchers(io, room, queued);
  await keepWatching(io, room);
  resetRoomForRematch(room);

  if (room.isQuickPlay) {
    await autoStartQuickPlayRematch(io, room);
  } else if (room.mode === "hella") {
    // No role setup screen: hella deals its own roles.
    io.to(roomId).emit("rematchBegin", { room });
    await require("./hella/phases.game").dealAndWalk(io, room);
  } else {
    await room.save();
    io.to(roomId).emit("rematchBegin", { room });
  }
  clearRematchTimer(roomId);
  await refreshSecondRoom(io, roomId);
};

// Players of the last game waiting for a second room watch the new one meanwhile. The caller saves.
const keepWatching = async (io, room) => {
  for (const id of room.secondRoomIds) {
    if (hasPlayer(room, id)) continue;
    for (const socket of getPlayerSockets(io, room.roomId, id)) {
      await seatSocket(io, socket, room.roomId, id, { spectator: true });
      if (!room.spectators.some((s) => String(s.user) === id)) room.spectators.push({ user: id });
    }
  }
};

// Who fills the seats of players who didn't accept: watchers in line, then people waiting for a
// second room, so nobody waits for one while this game has a seat.
const queuedFor = async (io, room, eligibleIds) => {
  const blocked = await blockedByHost(room);
  const here = new Set(socketsIn(io, room.roomId).map((s) => s.playerId));
  const waiting = room.secondRoomIds.filter((id) => here.has(id) && !eligibleIds.includes(id) && !blocked.has(id));
  const line = [...new Set([...(await waitingWatchers(io, room)), ...waiting])];
  return line.slice(0, Math.max(0, maxPlayersFor(room) - eligibleIds.length));
};

/**
 * Rematch deadline reached. Runs under the room lock (phase timer).
 */
const rematchTimeout = async (io, roomId) => {
  try {
    const room = await Room.findOne({ roomId }).populate(PLAYER_POPULATE);
    if (!room || room.status !== "playing" || room.gamePhase !== "rematch") {
      clearRematchTimer(roomId);
      return;
    }

    const eligibleIds = await getEligibleIds(io, room);
    const queued = await queuedFor(io, room, eligibleIds);
    const maintenance = await maintenanceFor(room.host);

    if (!maintenance && hasEnoughPlayers(room, eligibleIds.length + queued.length)) {
      // Auto-begin with accepted + connected players
      await launchRematch(io, room, eligibleIds, queued);
    } else {
      // Not enough players or maintenance, close room
      room.status = "ended";
      await room.save();
      clearRematchTimer(roomId);
      clearAllGracePeriodsForRoom(roomId);
      cancelTimer(roomId);
      if (maintenance) io.to(roomId).emit("maintenanceMode", maintenance);
      io.to(roomId).emit("roomClosed", { reason: "rematchTimeout" });
    }
  } catch (error) {
    console.error("[Rematch] Error handling timeout:", error);
  }
};

/**
 * Reset room fields for a new game.
 */
const resetRoomForRematch = (room) => {
  cancelTimer(room.roomId);

  room.status = "playing";
  setPhase(room, "roleSetup");
  room.skipVotes = [];
  room.mutedPlayers = [];
  room.roleDeclarations = new Map();
  room.gameResult = null;
  room.deal = undefined;
  room.actionLog = [];
  room.roundNumber = 1;
  room.votes = [];
  room.rematchAccepted = [];
  room.rematchQueue = [];
  if (room.hella) {
    room.hella.chores = [];
    room.hella.bodies = [];
    room.hella.drumUsedBy = [];
    room.hella.shieldUsedBy = [];
    room.hella.shields = [];
    room.hella.walkStartedAt = null;
  }

  // Reset player states
  reclaimColors(room.players);
  room.players.forEach((p) => {
    p.roleId = null;
    p.dealtRoleId = null;
    p.status = "alive";
    p.night = 1;
    p.kills = 0;
    p.target = null;
    p.playStatus = "playing";
    p.leftMidGame = false;
  });

  // Reset all action targets
  room.ba3atiTargets = [];
  room.al3omdaTargets = [];
  room.damazeenTargets = [];
  room.damazeenProtection = false;
  room.damazeenAttackUsedBy = [];
  room.damazeenProtectUsedBy = [];
  room.sitAlwada3Targets = [];
  room.abuJanzeerTargets = [];
  room.ballahTargets = [];
  room.ballahAttackUsedBy = [];
  room.ba3atiKabeerTargets = [];
  room.ba3atiKabeerConvertTargets = [];
  room.ba3atiKabeerConvertUsedBy = [];
  room.jenabuTargets = [];
  room.wadAlzalatTargets = [];
  room.wadAlzalatUsedBy = [];
  room.lastAl3omdaTargets = new Map();
};

/**
 * For quick play rematch: auto-assign roles and start night phase.
 */
const autoStartQuickPlayRematch = async (io, room) => {
  const distribution = calculateRandomDistribution(room.players.length, {
    damazeen: true,
    sitAlwada3: true,
    abuJanzeer: true,
    ballah: true,
    ba3atiKabeer: true,
  });

  const rolePool = [];
  Object.entries(distribution).forEach(([roleId, count]) => {
    rolePool.push(...Array(count).fill(roleId));
  });

  if (rolePool.length < room.players.length) {
    console.error(
      "[Rematch] Role pool size mismatch:",
      rolePool.length,
      "vs",
      room.players.length,
    );
    return;
  }

  // Fisher-Yates shuffle for uniform distribution
  const players = [...room.players];
  for (let i = players.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [players[i], players[j]] = [players[j], players[i]];
  }
  players.forEach((player, index) => {
    player.roleId = rolePool[index];
  });
  markDealt(room, distribution);

  setPhase(room, "night", ROUND_TIME);
  room.discussionTime = QUICK_PLAY_DISCUSSION_TIME;
  room.votesVisible = false;
  room.deadChat = false;
  await room.save();

  startPhaseTimer(io, room);
  // Emit rematchBegin so excluded players get properly cleaned up
  io.to(room.roomId).emit("rematchBegin", { room });
};

const clearRematchTimer = (roomId) => {
  if (getTimerPhase(roomId) === "rematch") cancelTimer(roomId);
};

const getRematchRemainingTime = (roomId) =>
  getTimerPhase(roomId) === "rematch" ? getRemainingTime(roomId) : 0;

module.exports = {
  startRematch,
  acceptRematch,
  joinRematch,
  seatFreed,
  beginRematch,
  clearRematchTimer,
  getRematchRemainingTime,
  rematchTimeout,
};
