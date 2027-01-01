// Second room: when a full room has watchers, people sign up and are moved together once enough did.
const Room = require("../models/room.model");
const { withRoomLock, runDetached } = require("./roomLock");
const { inRoomQueue } = require("./roomQueue");
const { PLAYER_POPULATE, hasPlayer, pidOf } = require("./roomUtils");
const { socketsIn, getPlayerSockets } = require("./roomMembership");
const { seatHolder, watcherSockets } = require("./seats.game");
const { startWaitingGracePeriod, cancelWaitingGracePeriod, isPlayerInGracePeriod } = require("./disconnect.game");
const { broadcastRoomsUpdate } = require("./roomsList");
const { getBlockPartners, blockDirection } = require("../services/friendship.service");
const { refusal } = require("../services/leaveWait.service");
const { maintenanceFor, refuseForMaintenance } = require("../services/maintenance.service");
const { maxPlayersFor, SECOND_ROOM_MIN } = require("../../utils/constants");

const POST_GAME = new Set(["gameOver", "rematch"]);

let enterRoom = null; // the normal join: (socket, roomId, userId), under the room's lock

const init = (io, join) => {
  enterRoom = join;
  Room.roomEvents.on("statusChanged", (roomId, status) => {
    if (status === "waiting") return;
    // The room it came from stops offering it. Looked up, so it survives a restart.
    runDetached(async () => {
      const parent = await Room.findOne({ secondRoomId: roomId, status: "playing" }, "roomId").lean();
      if (parent) await refreshSecondRoom(io, parent.roomId);
    }).catch((err) => console.error("[secondRoom] refresh failed:", err));
  });
};

const mayJoin = (room, userId) =>
  (room.isQuickPlay || room.host !== userId) && (POST_GAME.has(room.gamePhase) || !hasPlayer(room, userId));

const openChild = async (room) => {
  if (!room.secondRoomId) return null;
  const child = await Room.findOne({ roomId: room.secondRoomId }, "roomId status mode players.player").lean();
  return child && child.status === "waiting" && child.players.length < maxPlayersFor(child) ? child.roomId : null;
};

const stateOf = async (io, room) => {
  const held = room.players.filter(seatHolder(io, room)).length;
  const watchers = new Set(watcherSockets(io, room.roomId).map((s) => s.playerId)).size;
  const here = new Set(socketsIn(io, room.roomId).map((s) => s.playerId));
  return {
    roomId: room.roomId,
    // Someone dropped for a moment keeps their place in the saved list but isn't counted.
    ids: room.secondRoomIds.filter((id) => here.has(id) && mayJoin(room, id)),
    need: SECOND_ROOM_MIN,
    offered: held + watchers > maxPlayersFor(room),
    openRoomId: await openChild(room),
  };
};

/** Sends the room its sign-up state, or opens the second room when enough people are in. */
const refreshSecondRoom = (io, roomId) =>
  withRoomLock(roomId, async () => {
    const room = await Room.findOne({ roomId });
    if (!room || room.status !== "playing" || room.isQuickPlay) return;
    let state = await stateOf(io, room);
    if (!state.openRoomId && state.offered && state.ids.length >= SECOND_ROOM_MIN && !(await maintenanceFor(room.host))) {
      await openSecondRoom(io, room, state.ids);
      state = await stateOf(io, room);
    }
    io.to(roomId).emit("secondRoomState", state);
  });

// The first to sign up hosts, unless they and someone in the group block each other.
const pickHost = async (ids) => {
  for (const id of ids) {
    const partners = await getBlockPartners(id);
    if (!ids.some((other) => partners.has(other))) return id;
  }
  return ids[0];
};

const newRoomId = () => Math.random().toString(36).substring(2, 9);

const openSecondRoom = async (io, room, signedUp) => {
  const ids = signedUp.slice(0, maxPlayersFor(room));
  const child = await Room.create({
    roomId: newRoomId(),
    host: await pickHost(ids),
    players: ids.map((player) => ({ player })),
    mode: room.mode,
    modeLocked: room.modeLocked,
    isPublic: room.isPublic,
    settings: { revealVotes: room.settings?.revealVotes !== false },
  });
  room.secondRoomId = child.roomId;
  room.secondRoomIds = room.secondRoomIds.filter((id) => !ids.includes(id));
  room.rematchQueue = room.rematchQueue.filter((id) => !ids.includes(id));
  await room.save();

  if (child.mode === "hella") require("./hella/readiness.game").modeSet(child.roomId);
  for (const id of ids) sendToSecondRoom(io, room.roomId, child.roomId, id);
  if (child.isPublic) broadcastRoomsUpdate(io);
  console.log(`[secondRoom] ${room.roomId} opened ${child.roomId} for ${ids.length}`);
};

// `userId` is already in the second room's players; the move waits its turn in their socket's queue.
const sendToSecondRoom = (io, parentId, childId, userId) => {
  // Seating cancels this; if the move fails, the seat frees itself.
  startWaitingGracePeriod(io, childId, userId);
  const socket = socketsIn(io, parentId).filter((s) => s.playerId === userId).pop();
  runDetached(() => {
    if (socket) inRoomQueue(socket, () => moveSocket(io, socket, parentId, childId, userId));
    else seatLost(io, childId, userId, false).catch((err) => console.error("[secondRoom] seatLost:", err));
  });
};

const moveSocket = async (io, socket, parentId, childId, userId) => {
  if (!socket.connected || socket.gameRoomId !== parentId || socket.playerId !== userId) {
    return seatLost(io, childId, userId, socket.connected);
  }
  await require("../controllers/room.controller").leaveCurrentRoom(io, socket);
  await withRoomLock(childId, async () => {
    const child = await Room.findOne({ roomId: childId }).populate(PLAYER_POPULATE);
    if (!child || child.status === "ended" || !hasPlayer(child, userId)) {
      socket.emit("roomClosed");
      return;
    }
    socket.emit("secondRoomMoved", { room: child });
    await enterRoom(socket, childId, userId);
  });
};

// Never arrived: they went elsewhere (seat freed now) or dropped (the grace period decides).
// Either way they can't stay host, or the room would close on everyone who did arrive.
const seatLost = (io, childId, userId, wentElsewhere) =>
  withRoomLock(childId, async () => {
    const child = await Room.findOne({ roomId: childId }).populate(PLAYER_POPULATE);
    if (!child || child.status !== "waiting" || !hasPlayer(child, userId)) return;
    if (wentElsewhere) {
      cancelWaitingGracePeriod(childId, userId);
      child.players = child.players.filter((p) => pidOf(p) !== userId);
    }
    const next = child.players.map(pidOf).find((id) => id && id !== userId);
    const newHost = child.host === userId && next;
    if (newHost) child.host = next;
    if (!child.players.length) child.status = "ended";
    await child.save();
    if (newHost) io.to(childId).emit("hostMigrated", { newHostId: next, room: child });
    else io.to(childId).emit("playerLeft", child);
    if (child.isPublic) broadcastRoomsUpdate(io);
  });

// Takes a seat in a second room that is already open. Returns null, or why not.
const takeOpenSeat = (childId, userId) =>
  withRoomLock(childId, async () => {
    const child = await Room.findOne({ roomId: childId });
    if (!child || child.status !== "waiting") return "closed";
    if (hasPlayer(child, userId)) return null;
    if (await blockDirection(userId, child.host)) return "blocked";
    if (child.players.length >= maxPlayersFor(child)) return "full";
    child.players.push({ player: userId });
    await child.save();
    return null;
  });

const joinSecondRoom = (io, socket, roomId) =>
  withRoomLock(roomId, async () => {
    const userId = socket.playerId;
    if (!userId || !roomId || socket.gameRoomId !== roomId) return { ok: false, reason: "not_here" };
    const room = await Room.findOne({ roomId });
    if (!room || room.status !== "playing" || room.isQuickPlay || !mayJoin(room, userId)) {
      return { ok: false, reason: "not_allowed" };
    }
    if (await refuseForMaintenance(socket, userId)) return { ok: false, reason: "maintenance" };
    const wait = await refusal(userId);
    if (wait) return { ok: false, reason: "leave_wait", ...wait };
    const state = await stateOf(io, room);
    if (state.openRoomId) {
      const refused = await takeOpenSeat(state.openRoomId, userId);
      if (!refused) {
        await withdraw(room, userId);
        sendToSecondRoom(io, roomId, state.openRoomId, userId);
        return { ok: true };
      }
      await refreshSecondRoom(io, roomId);
      return { ok: false, reason: refused };
    }
    if (!state.offered) {
      await refreshSecondRoom(io, roomId);
      return { ok: false, reason: "has_seats" };
    }
    if (!room.secondRoomIds.includes(userId)) {
      const hadAccepted = room.rematchAccepted.includes(userId);
      room.rematchAccepted = room.rematchAccepted.filter((id) => id !== userId);
      room.secondRoomIds.push(userId);
      await room.save();
      if (hadAccepted) await emitRematch(io, room);
    }
    await refreshSecondRoom(io, roomId);
    return { ok: true };
  });

const emitRematch = async (io, room) => {
  await room.populate(PLAYER_POPULATE);
  io.to(room.roomId).emit("rematchUpdate", { acceptedIds: room.rematchAccepted, room });
};

const withdraw = async (room, userId) => {
  room.secondRoomIds = room.secondRoomIds.filter((id) => id !== userId);
  room.rematchQueue = room.rematchQueue.filter((id) => id !== userId);
  await room.save();
};

const cancelSecondRoom = (io, socket, roomId) =>
  withRoomLock(roomId, async () => {
    if (!socket.playerId || !roomId || socket.gameRoomId !== roomId) return { ok: false, reason: "not_here" };
    await Room.updateOne({ roomId }, { $pull: { secondRoomIds: socket.playerId } });
    await refreshSecondRoom(io, roomId);
    return { ok: true };
  });

/** The live second room of `roomId` this user was moved to, if their app never heard about it. */
const movedTo = async (io, roomId, userId) => {
  const parent = await Room.findOne({ roomId }, "secondRoomId").lean();
  if (!parent?.secondRoomId) return null;
  const childId = parent.secondRoomId;
  const child = await Room.findOne({ roomId: childId, "players.player": userId }).populate(PLAYER_POPULATE);
  if (child?.status === "waiting") return child;
  // Mid-game only if they dropped: someone who left that game on purpose is free to watch this one.
  const dropped = isPlayerInGracePeriod(userId, childId) || getPlayerSockets(io, childId, userId).length > 0;
  return child?.status === "playing" && dropped ? child : null;
};

module.exports = { init, refreshSecondRoom, joinSecondRoom, cancelSecondRoom, movedTo };
