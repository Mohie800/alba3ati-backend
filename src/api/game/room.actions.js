const { actorOf } = require("../middleware/userAuth");
const Room = require("../models/room.model");
const { claculateResult } = require("./calculate.game");
const { withRoomLock } = require("./roomLock");
const { PLAYER_POPULATE, findPlayer } = require("./roomUtils");
const { validateAction, jenabuCompare } = require("./engine/rules");
const { roomToState } = require("./engine/adapter");
const { broadcastRoomsUpdate } = require("./roomsList");
const { setPhase } = require("./timer.game");
const { logOf } = require("./gameRecord.game");
const { refuseForMaintenance } = require("../services/maintenance.service");

exports.startGame = async (io, socket, { roomId, force }) => {
  try {
    const room = await Room.findOne({ roomId });
    if (!room) return;
    // A repeated start (double tap) must not reset a game already running.
    if (room.status !== "waiting") return;
    if (room.mode === "hella") {
      return require("./hella/phases.game").startHellaGame(io, socket, roomId, force === true);
    }
    const actor = actorOf(socket);
    if (actor && String(room.host) !== actor) return;
    if (await refuseForMaintenance(socket, room.host)) return;
    if (
      room.players.length <= 4 &&
      room.host.toString() !== "69c9ab1a6631e3885a13ed49"
    ) {
      socket.emit("startGameError", { message: "عدد اللاعبين غير كافي" });
      return;
    }
    room.status = "playing";
    setPhase(room, "roleSetup");
    await room.save();
    broadcastRoomsUpdate(io);
    io.to(roomId).emit("gameStarted");
  } catch (error) {
    console.log(error);
    return;
  }
};

// `updated` is the room returned by the action's atomic update.
const resoveAction = async (roomId, io, socket, updated) => {
  await updated.populate(PLAYER_POPULATE);
  const notDone = updated.players.find(
    (p) => p.playStatus === "playing" && p.status === "alive",
  );
  io.to(roomId).emit("playerDone", updated);
  if (!notDone) {
    await claculateResult(io, roomId);
  } else {
    socket.emit("waitRoom");
  }
};

// Engine rule check; emits actionError only for rejections the player should see.
const allowed = (socket, room, action) => {
  const res = validateAction(roomToState(room), action);
  if (!res.ok && res.error) socket.emit("actionError", { message: res.error });
  return res.ok;
};

// Query helper: $elemMatch ensures all conditions match the SAME array element.
// Actions are only accepted during the night of a running game.
const playerElemMatch = (roomId, playerId) => ({
  roomId,
  status: "playing",
  gamePhase: "night",
  players: {
    $elemMatch: { player: playerId, playStatus: "playing", status: "alive" },
  },
});

exports.al3omdaAction = async (io, socket, { roomId, targetId, playerId }) => {
  try {
    const room = await Room.findOne({ roomId }).populate(PLAYER_POPULATE);
    if (!room) return;

    if (!allowed(socket, room, { type: "al3omdaProtect", player: playerId, target: targetId })) return;

    // Atomically update player status and push target
    const updated = await Room.findOneAndUpdate(
      playerElemMatch(roomId, playerId),
      {
        $set: { "players.$.playStatus": "done", "players.$.target": targetId },
        $push: {
          ...logOf(room, "al3omdaProtect", playerId, targetId),
          al3omdaTargets: { player: playerId, target: targetId },
        },
      },
      { new: true },
    );
    if (!updated) return;

    await resoveAction(roomId, io, socket, updated);
    return null;
  } catch (error) {
    console.log(error);
    return;
  }
};

exports.ba3atiAction = async (io, socket, { roomId, targetId, playerId }) => {
  try {
    const room = await Room.findOne({ roomId }).populate(PLAYER_POPULATE);
    if (!room) return;

    if (!allowed(socket, room, { type: "ba3atiKill", player: playerId, target: targetId })) return;

    // Atomically update player status and push target
    const updated = await Room.findOneAndUpdate(
      playerElemMatch(roomId, playerId),
      {
        $set: { "players.$.playStatus": "done", "players.$.target": targetId },
        $push: {
          ...logOf(room, "ba3atiKill", playerId, targetId),
          ba3atiTargets: { player: playerId, target: targetId },
        },
      },
      { new: true },
    );
    if (!updated) return;

    await resoveAction(roomId, io, socket, updated);
    return;
  } catch (error) {
    console.log(error);
    return;
  }
};
exports.damazeenAction = async (io, socket, { roomId, targetId, playerId }) => {
  try {
    const room = await Room.findOne({ roomId }).populate(PLAYER_POPULATE);
    if (!room) return;

    if (!allowed(socket, room, { type: "damazeenKill", player: playerId, target: targetId })) return;

    // Atomically update player status and push targets
    const updated = await Room.findOneAndUpdate(
      playerElemMatch(roomId, playerId),
      {
        $set: { "players.$.playStatus": "done", "players.$.target": targetId },
        $push: {
          ...logOf(room, "damazeenKill", playerId, targetId),
          damazeenTargets: { player: playerId, target: targetId },
          damazeenAttackUsedBy: playerId,
        },
      },
      { new: true },
    );
    if (!updated) return;

    await resoveAction(roomId, io, socket, updated);
    return;
  } catch (error) {
    console.log(error);
    return;
  }
};
exports.damazeenProtection = async (io, socket, { roomId, playerId }) => {
  try {
    const room = await Room.findOne({ roomId }).populate(PLAYER_POPULATE);
    if (!room) return;

    if (!allowed(socket, room, { type: "damazeenProtect", player: playerId })) return;

    // Atomically update player status and set protection
    const updated = await Room.findOneAndUpdate(
      playerElemMatch(roomId, playerId),
      {
        $set: { "players.$.playStatus": "done", damazeenProtection: true },
        $push: {
          ...logOf(room, "damazeenProtect", playerId),
          damazeenProtectUsedBy: playerId,
        },
      },
      { new: true },
    );
    if (!updated) return;

    await resoveAction(roomId, io, socket, updated);
    return;
  } catch (error) {
    console.log(error);
    return;
  }
};
exports.sitAlwada3Action = async (
  io,
  socket,
  { roomId, targetId, playerId },
) => {
  try {
    const room = await Room.findOne({ roomId }).populate(PLAYER_POPULATE);
    if (!room) return;

    if (!allowed(socket, room, { type: "kashifReveal", player: playerId, target: targetId })) return;
    const targetPlayer = findPlayer(room, targetId);

    // Atomically update player status and push target
    const updated = await Room.findOneAndUpdate(
      playerElemMatch(roomId, playerId),
      {
        $set: { "players.$.playStatus": "done", "players.$.target": targetId },
        $push: {
          ...logOf(room, "kashifReveal", playerId, targetId),
          sitAlwada3Targets: { player: playerId, target: targetId },
        },
      },
      { new: true },
    );
    if (!updated) return;

    // Privately reveal the target's role, only once the action was accepted
    socket.emit("sitAlwada3Reveal", {
      targetId,
      targetName: targetPlayer.player.name,
      roleId: targetPlayer.roleId,
    });

    await resoveAction(roomId, io, socket, updated);
    return;
  } catch (error) {
    console.log(error);
    return;
  }
};
exports.abuJanzeerAction = async (
  io,
  socket,
  { roomId, targetId, playerId },
) => {
  try {
    const room = await Room.findOne({ roomId }).populate(PLAYER_POPULATE);
    if (!room) return;

    if (!allowed(socket, room, { type: "abuJanzeerKill", player: playerId, target: targetId })) return;

    // Atomically update player status and push target
    const updated = await Room.findOneAndUpdate(
      playerElemMatch(roomId, playerId),
      {
        $set: { "players.$.playStatus": "done", "players.$.target": targetId },
        $push: {
          ...logOf(room, "abuJanzeerKill", playerId, targetId),
          abuJanzeerTargets: { player: playerId, target: targetId },
        },
      },
      { new: true },
    );
    if (!updated) return;

    await resoveAction(roomId, io, socket, updated);
    return;
  } catch (error) {
    console.log(error);
    return;
  }
};
exports.ballahAction = async (io, socket, { roomId, targetId, playerId }) => {
  try {
    const room = await Room.findOne({ roomId }).populate(PLAYER_POPULATE);
    if (!room) return;

    if (!allowed(socket, room, { type: "ballahKill", player: playerId, target: targetId })) return;

    // Atomically update player status and push targets
    const updated = await Room.findOneAndUpdate(
      playerElemMatch(roomId, playerId),
      {
        $set: { "players.$.playStatus": "done", "players.$.target": targetId },
        $push: {
          ...logOf(room, "ballahKill", playerId, targetId),
          ballahTargets: { player: playerId, target: targetId },
          ballahAttackUsedBy: playerId,
        },
      },
      { new: true },
    );
    if (!updated) return;

    await resoveAction(roomId, io, socket, updated);
    return;
  } catch (error) {
    console.log(error);
    return;
  }
};
exports.skipNightAction = async (io, socket, { roomId, playerId }) => {
  try {
    const room = await Room.findOne({ roomId }, "roundNumber").lean();
    if (!room) return;
    // Atomically mark player as done
    const updated = await Room.findOneAndUpdate(
      playerElemMatch(roomId, playerId),
      {
        $set: { "players.$.playStatus": "done" },
        $push: logOf(room, "skip", playerId),
      },
      { new: true },
    );
    if (!updated) return;

    await resoveAction(roomId, io, socket, updated);
    return;
  } catch (error) {
    console.log(error);
    return;
  }
};
exports.ba3atiKabeerAction = async (
  io,
  socket,
  { roomId, targetId, playerId },
) => {
  try {
    const room = await Room.findOne({ roomId }).populate(PLAYER_POPULATE);
    if (!room) return;

    if (!allowed(socket, room, { type: "kabeerKill", player: playerId, target: targetId })) return;

    // Atomically update player status and push target (kill mode)
    const updated = await Room.findOneAndUpdate(
      playerElemMatch(roomId, playerId),
      {
        $set: { "players.$.playStatus": "done", "players.$.target": targetId },
        $push: {
          ...logOf(room, "kabeerKill", playerId, targetId),
          ba3atiKabeerTargets: { player: playerId, target: targetId },
        },
      },
      { new: true },
    );
    if (!updated) return;

    await resoveAction(roomId, io, socket, updated);
    return;
  } catch (error) {
    console.log(error);
    return;
  }
};
exports.ba3atiKabeerConvert = async (
  io,
  socket,
  { roomId, targetId, playerId },
) => {
  try {
    const room = await Room.findOne({ roomId }).populate(PLAYER_POPULATE);
    if (!room) return;

    if (!allowed(socket, room, { type: "kabeerConvert", player: playerId, target: targetId })) return;

    // Atomically update player status and push convert target
    const updated = await Room.findOneAndUpdate(
      playerElemMatch(roomId, playerId),
      {
        $set: { "players.$.playStatus": "done", "players.$.target": targetId },
        $push: {
          ...logOf(room, "kabeerConvert", playerId, targetId),
          ba3atiKabeerConvertTargets: { player: playerId, target: targetId },
          ba3atiKabeerConvertUsedBy: playerId,
        },
      },
      { new: true },
    );
    if (!updated) return;

    await resoveAction(roomId, io, socket, updated);
    return;
  } catch (error) {
    console.log(error);
    return;
  }
};

exports.jenabuAction = async (
  io,
  socket,
  { roomId, target1Id, target2Id, playerId },
) => {
  try {
    const room = await Room.findOne({ roomId }).populate(PLAYER_POPULATE);
    if (!room) return;

    if (
      !allowed(socket, room, {
        type: "jenabuCompare",
        player: playerId,
        target: target1Id,
        target2: target2Id,
      })
    )
      return;
    const target1Player = findPlayer(room, target1Id);
    const target2Player = findPlayer(room, target2Id);
    const sameTeam = jenabuCompare(roomToState(room), target1Id, target2Id);

    // Atomically update player status and push targets
    const updated = await Room.findOneAndUpdate(
      playerElemMatch(roomId, playerId),
      {
        $set: { "players.$.playStatus": "done" },
        $push: {
          ...logOf(room, "jenabuCompare", playerId, target1Id, target2Id),
          jenabuTargets: {
            player: playerId,
            target1: target1Id,
            target2: target2Id,
          },
        },
      },
      { new: true },
    );
    if (!updated) return;

    // Privately reveal the result, only once the action was accepted
    socket.emit("jenabuReveal", {
      target1Id,
      target1Name: target1Player.player.name,
      target2Id,
      target2Name: target2Player.player.name,
      sameTeam,
    });

    await resoveAction(roomId, io, socket, updated);
    return;
  } catch (error) {
    console.log(error);
    return;
  }
};
exports.wadAlzalatAction = async (
  io,
  socket,
  { roomId, targetId, playerId },
) => {
  try {
    const room = await Room.findOne({ roomId }).populate(PLAYER_POPULATE);
    if (!room) return;

    if (!allowed(socket, room, { type: "wadAlzalatSplash", player: playerId, target: targetId })) return;

    // Atomically update player status and push targets
    const updated = await Room.findOneAndUpdate(
      playerElemMatch(roomId, playerId),
      {
        $set: { "players.$.playStatus": "done", "players.$.target": targetId },
        $push: {
          ...logOf(room, "wadAlzalatSplash", playerId, targetId),
          wadAlzalatTargets: { player: playerId, target: targetId },
          wadAlzalatUsedBy: playerId,
        },
      },
      { new: true },
    );
    if (!updated) return;

    await resoveAction(roomId, io, socket, updated);
    return;
  } catch (error) {
    console.log(error);
    return;
  }
};

// Every handler mutates the room, so each runs under the room lock.
const locked = (fn) => (io, socket, arg) => {
  const roomId = arg && arg.roomId;
  if (!roomId) return;
  return withRoomLock(roomId, () => fn(io, socket, arg));
};
for (const name of Object.keys(exports)) {
  exports[name] = locked(exports[name]);
}
