const Room = require("../models/room.model");
const { cancelTimer, setPhase, startPhaseTimer } = require("./timer.game");
const { VOTE_RESULTS_TIME } = require("../../utils/constants");
const { PLAYER_POPULATE } = require("./roomUtils");
const { resolveVote } = require("./engine/rules");
const { roomToState, applyPlayersToRoom } = require("./engine/adapter");

// Clears per-round action state for the next night.
const resetRoundState = (room) => {
  room.players.forEach((P) => {
    P.playStatus = "playing";
  });
  room.votes = [];
  room.al3omdaTargets = [];
  room.ba3atiTargets = [];
  room.damazeenTargets = [];
  room.sitAlwada3Targets = [];
  room.abuJanzeerTargets = [];
  room.ballahTargets = [];
  room.ba3atiKabeerTargets = [];
  room.ba3atiKabeerConvertTargets = [];
  room.jenabuTargets = [];
  room.wadAlzalatTargets = [];
  room.damazeenProtection = false;
  room.skipVotes = [];
  room.mutedPlayers = [];
};

// Resolves the vote. Runs under the room lock; the phase guard makes a second
// trigger (vote timer racing the last vote) a no-op.
exports.claculateVoteResult = async (io, roomId) => {
  const room = await Room.findOne({ roomId }).populate(PLAYER_POPULATE);
  if (!room || room.status !== "playing" || room.gamePhase !== "voting") {
    return null;
  }
  cancelTimer(roomId);
  io.to(roomId).emit("stopTimer");

  // Only votes for players still alive count; anything else is ignored.
  const { state, eliminated } = resolveVote(roomToState(room), room.votes);
  applyPlayersToRoom(room, state);

  setPhase(room, "voteResults", VOTE_RESULTS_TIME);
  // Clients get this round's votes; the saved room is already reset for the
  // next night (one save, so a crash can't leave a half-reset round).
  const snapshot = room.toJSON();
  resetRoundState(room);
  await room.save();

  io.to(roomId).emit("vote-res", { room: snapshot, eliminated });
  startPhaseTimer(io, room);
  return null;
};
