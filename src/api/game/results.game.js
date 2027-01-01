const { ROUND_TIME } = require("../../utils/constants");
const Room = require("../models/room.model");
const { setPhase, startPhaseTimer, cancelTimer } = require("./timer.game");
const { advanceToVoting } = require("./skipDiscussion.game");
const { getRoleDeclarations } = require("./declareRole.game");
const { updatePlayerStats, didPlayerWin } = require("./statsUpdate.game");
const { recordGameEnd } = require("./dailyStats.game");
const { recordGame } = require("./gameRecord.game");
const { PLAYER_POPULATE, pidOf } = require("./roomUtils");
const { awardXp } = require("../services/xp.service");
const { decideWinner } = require("./engine/rules");
const scriptGuard = require("../services/scriptGuard.service");

// Discussion timer expired. The timer already emitted "timerEnds".
const startVotingPhase = async (io, roomId) => {
  const room = await Room.findOne({ roomId });
  if (!room || room.status !== "playing" || room.gamePhase !== "discussion") return;
  await advanceToVoting(io, room, { emitTimerEnds: false });
};

// The host left during the game: someone else has to be able to offer the rematch.
const replaceLostHost = async (io, room) => {
  const { passHost, announceHost, hostIsHere } = require("./host.game");
  const { isPlayerInGracePeriod } = require("./disconnect.game");
  if (room.isQuickPlay || hostIsHere(io, room) || isPlayerInGracePeriod(room.host, room.roomId)) return;
  if (!(await passHost(io, room))) return;
  await room.save();
  announceHost(io, room);
};

// Saves everyone's XP; level-up coins go into the balances the app is about to show.
const giveXp = async (room, win, score, endedAt, coinRewards) => {
  const won = new Set(room.players.filter((p) => p.player && didPlayerWin(p.roleId, win) === "win").map(pidOf));
  const xp = await awardXp(score, won, endedAt, { roomId: room.roomId, gameNumber: room.gamesCompleted });
  for (const p of room.players) {
    const mine = xp[pidOf(p)];
    if (!mine) continue;
    // Populated before the game ended.
    p.player.level = mine.to.level;
    p.player.xp = mine.total;
    if (coinRewards[pidOf(p)]) coinRewards[pidOf(p)].newBalance = mine.balance;
  }
  return xp;
};

// Ends the game with `win` in one save. Room populated, under the room lock.
const finishGame = async (io, room, win, endedBy) => {
  const roomId = room.roomId;
  cancelTimer(roomId);
  setPhase(room, "gameOver");
  room.gameResult = win;
  room.gamesCompleted = (room.gamesCompleted || 0) + 1;
  const endedAt = new Date();
  room.gameHistory.push({
    result: win,
    endedAt,
    playerCount: room.players.filter((p) => p.player).length,
    rounds: room.roundNumber,
  });
  if (room.gameHistory.length > 50) room.gameHistory.splice(0, room.gameHistory.length - 50);
  const score = room.mode === "hella" ? require("./hella/phases.game").scoreRoom(room, win, endedAt) : null;
  await room.save();
  await recordGame(room, win, endedAt, endedBy);
  const scripted = scriptGuard.enabled() ? scriptGuard.scriptedPlayers(room, endedAt, endedBy) : [];
  if (scripted.length) scriptGuard.freeze(io, room, scripted, endedAt);
  // A match no people could have played counts for nobody.
  const coinRewards = scripted.length ? {} : await updatePlayerStats(room, win);
  if (!scripted.length) recordGameEnd(room, win);
  const xp = score && !scripted.length ? await giveXp(room, win, score, endedAt, coinRewards) : undefined;
  io.to(roomId).emit("gameOver", { room, win, coinRewards, xp });
  if (room.mode === "hella") require("./hella/phases.game").onGameOver(roomId);
  await replaceLostHost(io, room);
};

// Runs under the room lock after night results (voted=false) or vote results
// (voted=true); the phase guard drops duplicate or stale calls. Every outcome
// is one save, so a crash can't apply the round increment twice.
const nightResults = async (io, roomId, voted) => {
  try {
    const room = await Room.findOne({ roomId }).populate(PLAYER_POPULATE);
    if (!room || room.status !== "playing") return false;
    if (room.gamePhase !== (voted ? "voteResults" : "nightResults")) return false;
    if (voted) {
      room.roundNumber = room.roundNumber + 1;
      room.players
        .filter((p) => p.status === "alive")
        .forEach((p) => (p.night = p.night + 1));
    }
    const alivePlayers = room.players.filter((p) => p.status === "alive");
    const win = decideWinner(alivePlayers, { parity: room.mode === "hella" });

    if (win) {
      await finishGame(io, room, win, voted ? "vote" : "night");
      return false;
    }

    if (voted && room.mode === "hella") {
      await require("./hella/phases.game").startWalk(io, room);
      return true;
    }

    // continue to the next night with the updated room status and players' statuses
    if (voted) {
      setPhase(room, "night", ROUND_TIME);
      await room.save();
      io.to(roomId).emit("nextNight", room);
      startPhaseTimer(io, room);
    } else {
      setPhase(room, "discussion", room.discussionTime);
      await room.save();
      io.to(roomId).emit("roleDeclarationsSync", {
        declarations: getRoleDeclarations(room),
      });
      startPhaseTimer(io, room);
    }
    return true;
  } catch (error) {
    console.error(error);
    return false;
  }
};

module.exports = { nightResults, startVotingPhase, finishGame };
