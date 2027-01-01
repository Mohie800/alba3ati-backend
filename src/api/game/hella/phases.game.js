// الحلة phases: walk → meeting → discussion / voting / voteResults (classic code) → walk.
// Everything here runs under the room lock unless noted.
const Room = require("../../models/room.model");
const config = require("../../../config/config");
const { withRoomLock } = require("../roomLock");
const { setPhase, startPhaseTimer } = require("../timer.game");
const { PLAYER_POPULATE, pidOf } = require("../roomUtils");
const { decideWinner } = require("../engine/rules");
const { broadcastRoomsUpdate } = require("../roomsList");
const R = require("./rules.game");
const { scoreGame } = require("./xp.game");
const { sims } = require("./sim.game");
const { markDealt, logOf } = require("../gameRecord.game");
const { currentPackVersion, levelFor } = require("./level.game");

const DEV_HOST = "69c9ab1a6631e3885a13ed49";

// Set by namespace.game.js; null when hella is disabled (no sim, nobody can move).
let simFactory = null;
const setSimFactory = (f) => (simFactory = f);
const simOf = (roomId) => (simFactory ? simFactory(roomId) : null);

const endsAtOf = (room) => (room.phaseEndsAt ? new Date(room.phaseEndsAt).getTime() : null);

/** What the sim needs from Mongo. `room` must be populated (names). */
function matchInfo(room) {
  const h = room.hella || {};
  return {
    phase: room.gamePhase,
    endsAt: endsAtOf(room),
    packVersion: h.packVersion || 0,
    players: room.players
      .filter((p) => p.player)
      .map((p) => ({
        userId: pidOf(p),
        name: p.player.name || "",
        character: p.player.hellaCharacter || "man",
        pet: p.player.hellaLoadout?.pet || null,
        color: p.color,
        roleId: p.roleId,
        alive: p.status === "alive",
      })),
    chores: (h.chores || []).map((c) =>
      c.long
        ? { player: c.player, long: c.long, step: c.step || 0, readyAt: c.readyAt ? new Date(c.readyAt).getTime() : 0, done: !!c.done }
        : { player: c.player, station: c.station, done: !!c.done },
    ),
    shields: [...(h.shields || [])],
    shieldUsedBy: [...(h.shieldUsedBy || [])],
    progress: R.choreProgress(h.chores),
  };
}

const emitPhase = (io, room) =>
  io.to(room.roomId).emit("hellaPhase", { phase: room.gamePhase, room, endsAt: endsAtOf(room) });

const finishGame = (io, room, win, endedBy) => require("../results.game").finishGame(io, room, win, endedBy);

/** Main-namespace startGame for a hella room (not under the lock when called). */
const startHellaGame = (io, socket, roomId, force = false) =>
  withRoomLock(roomId, async () => {
    const room = await Room.findOne({ roomId }).populate(PLAYER_POPULATE);
    if (!room || room.status !== "waiting" || room.mode !== "hella") return;
    if (socket.playerId && room.host !== socket.playerId) return;
    if (await require("../../services/maintenance.service").refuseForMaintenance(socket, room.host)) return;
    const real = room.players.filter((p) => p.player);
    if (real.length < R.HELLA_MIN_PLAYERS && room.host !== DEV_HOST && !config.hellaDevBots) {
      socket.emit("startGameError", { message: `الحلة تحتاج ${R.HELLA_MIN_PLAYERS} لاعبين على الأقل` });
      return;
    }
    const readiness = require("./readiness.game");
    const check = readiness.startCheck(roomId, real.map(pidOf), force);
    if (!check.ok) {
      // A pack published while they waited: lobbies see they're behind and fetch it.
      readiness.broadcast(io, roomId);
      socket.emit("startGameError", { message: "استنى الكل يكمّلوا تحميل الحلة", hellaWaiting: check.waiting, canForceAt: check.canForceAt });
      return;
    }
    room.status = "playing";
    await dealAndWalk(io, room);
    broadcastRoomsUpdate(io);
  });

// Players whose app sends hellaLong in the main socket's auth (single process: all sockets are local).
function longCapable(io, roomId) {
  const ids = new Set();
  for (const s of io.of("/").sockets.values()) {
    if (s.gameRoomId === roomId && s.playerId && String(s.handshake?.auth?.hellaLong || "") === "1") ids.add(String(s.playerId));
  }
  return ids;
}

/** New game in a room already set to playing (start or rematch): deal roles + chores, first walk. */
async function dealAndWalk(io, room) {
  const real = room.players.filter((p) => p.player);
  const roles = R.dealHellaRoles(real.map(pidOf));
  real.forEach((p) => {
    p.roleId = roles[pidOf(p)];
    p.status = "alive";
    p.playStatus = "playing";
    p.leftDead = false;
  });
  markDealt(room);
  // The pack published now is the one this game is played on, to the end.
  room.hella.packVersion = currentPackVersion();
  const level = levelFor(room.hella.packVersion);
  const longOk = longCapable(io, room.roomId);
  room.hella.chores = R.dealChores(roles, level.stations, Math.random, level.longChores, (p) => longOk.has(String(p)));
  room.hella.bodies = [];
  room.hella.drumUsedBy = [];
  room.hella.shieldUsedBy = [];
  room.hella.shields = [];
  room.hella.left = [];
  room.hella.scores = [];
  room.hella.star = null;
  room.hella.shortGame = false;
  room.hella.meeting = { reason: null, by: null, found: null, zone: null, victims: [] };
  room.discussionTime = R.HELLA_DISCUSSION_TIME;
  room.roundNumber = 1;
  io.to(room.roomId).emit("hellaStarted", { room });
  await startWalk(io, room);
}

/** The leavers' open chores stop counting. True if that ended the game (the rest were all done). */
async function excuseLeavers(io, room) {
  const left = [...(room.hella.left || [])];
  if (!left.length) return false;
  room.hella.left = [];
  if (!R.excuseChores(room.hella.chores, left)) return false;
  sims.get(room.roomId)?.setProgress(R.choreProgress(room.hella.chores));
  if (!R.choresComplete(room.hella.chores)) return false;
  await finishGame(io, room, "2", "chores");
  return true;
}

/** Populated room, already past the alive-count win check. */
async function startWalk(io, room) {
  if (await excuseLeavers(io, room)) return;
  room.hella.walkStartedAt = new Date();
  room.hella.bodies = [];
  setPhase(room, "walk", R.WALK_TIME);
  await room.save();
  emitPhase(io, room);
  startPhaseTimer(io, room);
  const sim = simOf(room.roomId);
  if (sim) {
    sim.setMatch(matchInfo(room));
    sim.beginWalk(endsAtOf(room));
  }
}

/** Ends the walk: everyone to the ديوان, every body found so far is announced. */
async function startMeeting(io, room, { reason, by = null, found = null }) {
  if (await excuseLeavers(io, room)) return;
  const bodies = room.hella.bodies || [];
  const foundBody = found ? bodies.find((b) => b.player === found) : null;
  room.hella.meeting = {
    reason,
    by,
    found,
    zone: foundBody ? foundBody.zone : null,
    victims: bodies.map((b) => b.player),
  };
  room.hella.bodies = [];
  if (by) room.actionLog.push(logOf(room, found ? "hellaBody" : "hellaDrum", by, found || undefined).actionLog);
  setPhase(room, "meeting", R.MEETING_TIME);
  await room.save();
  emitPhase(io, room);
  startPhaseTimer(io, room);
  sims.get(room.roomId)?.freeze("meeting", endsAtOf(room));
}

// Timer handlers (timer.game.js runs them under the lock).
async function walkEnds(io, roomId) {
  const room = await Room.findOne({ roomId }).populate(PLAYER_POPULATE);
  if (!room || room.status !== "playing" || room.gamePhase !== "walk") return;
  await startMeeting(io, room, { reason: "dawn" });
}

async function meetingEnds(io, roomId) {
  const room = await Room.findOne({ roomId }).populate(PLAYER_POPULATE);
  if (!room || room.status !== "playing" || room.gamePhase !== "meeting") return;
  room.discussionTime = R.discussionTimeFor(room.players.filter((p) => p.player && p.status === "alive").length);
  setPhase(room, "discussion", room.discussionTime);
  await room.save();
  emitPhase(io, room);
  startPhaseTimer(io, room);
  sims.get(roomId)?.freeze("discussion", endsAtOf(room));
}

/** After a player left mid-game (disconnect.game.js): ghost them, maybe end the game. */
async function afterLeave(io, room) {
  const sim = sims.get(room.roomId);
  for (const p of room.players) if (p.status === "dead") sim?.markDead(pidOf(p));
  const win = decideWinner(room.players.filter((p) => p.player && p.status === "alive"), { parity: true });
  if (win) {
    await room.populate(PLAYER_POPULATE);
    await finishGame(io, room, win, "left");
  }
}

function onGameOver(roomId) {
  sims.get(roomId)?.endMatch();
}

/** Restart recovery: a walk in progress becomes a meeting (positions were lost). Mutates only. */
function convertWalkToMeeting(room) {
  const bodies = room.hella.bodies || [];
  room.hella.meeting = {
    reason: "restart",
    by: null,
    found: null,
    zone: null,
    victims: bodies.map((b) => b.player),
  };
  room.hella.bodies = [];
  setPhase(room, "meeting", R.MEETING_TIME);
}

/** A /hella socket joined a sim with no match loaded (server restarted, sim dropped). Not under the lock. */
async function ensureMatch(sim, roomId) {
  if (sim.match) return;
  const room = await Room.findOne({ roomId }).populate(PLAYER_POPULATE);
  if (!room || room.status !== "playing" || room.mode !== "hella") return;
  if (room.gamePhase === "gameOver" || room.gamePhase === "rematch") return;
  if (sim.match) return;
  sim.setMatch(matchInfo(room));
  if (room.gamePhase === "walk") sim.beginWalk(endsAtOf(room));
}

/** Fills in the scores and the star of a game that just ended. Mutates only. */
function scoreRoom(room, win, endedAt) {
  const { didPlayerWin } = require("../statsUpdate.game");
  const score = scoreGame({
    players: room.players
      .filter((p) => p.player)
      .map((p) => ({
        id: pidOf(p),
        roleId: p.roleId,
        status: p.status,
        kills: p.kills,
        left: p.leftMidGame,
        leftDead: p.leftDead,
        outcome: didPlayerWin(p.roleId, win),
      })),
    chores: room.hella.chores,
    votes: (room.actionLog || []).filter((a) => a.type === "vote"),
    seconds: room.deal?.at ? (endedAt - room.deal.at) / 1000 : null,
  });
  room.hella.scores = score.players;
  room.hella.star = score.star;
  room.hella.shortGame = score.short;
  return score;
}

module.exports = {
  scoreRoom,
  setSimFactory,
  matchInfo,
  startHellaGame,
  dealAndWalk,
  startWalk,
  startMeeting,
  walkEnds,
  meetingEnds,
  afterLeave,
  onGameOver,
  convertWalkToMeeting,
  ensureMatch,
};
