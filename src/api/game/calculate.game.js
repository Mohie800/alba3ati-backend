const Room = require("../models/room.model");
const { cancelTimer, setPhase, startPhaseTimer } = require("./timer.game");
const { NIGHT_RESULTS_TIME } = require("../../utils/constants");
const { PLAYER_POPULATE } = require("./roomUtils");
const { resolveNight } = require("./engine/rules");
const {
  roomToState,
  nightActionsFromRoom,
  applyPlayersToRoom,
} = require("./engine/adapter");

// Resolves the night. Runs under the room lock; the phase guard makes a second
// trigger (timer expiry racing the last action) a no-op.
module.exports.claculateResult = async (io, roomId) => {
  try {
    const room = await Room.findOne({ roomId }).populate(PLAYER_POPULATE);
    if (!room || room.status !== "playing" || room.gamePhase !== "night") {
      return null;
    }
    // Stop the night timer first so no stray tick reaches clients after
    // "timeout" (a tick during nightResults flips the client to discussion).
    cancelTimer(roomId);

    const { state, outcome } = resolveNight(
      roomToState(room),
      nightActionsFromRoom(room),
    );
    applyPlayersToRoom(room, state);
    room.lastAl3omdaTargets = state.lastAl3omdaTargets;

    room.players.forEach((P) => {
      P.playStatus = "playing";
    });
    setPhase(room, "nightResults", NIGHT_RESULTS_TIME);
    await room.save();
    io.to(roomId).emit("timeout", {
      room,
      newlyDead: outcome.newlyDead,
      abuJanzeerDead: outcome.abuJanzeerDead,
      ballahKills: outcome.ballahKills,
      ba3atiKabeerConverted: outcome.converted,
      wadAlzalatResults: outcome.wadAlzalatResults,
    });
    io.to(roomId).emit("stopTimer");
    startPhaseTimer(io, room);

    return room;
  } catch (error) {
    console.error("Error updating player status:", error);
    return null;
  }
};
