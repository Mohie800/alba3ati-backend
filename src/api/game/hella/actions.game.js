// /hella actions. Each is checked against sim memory first (cheap reject), then
// re-checked under the room lock against both the sim and Mongo before writing.
const Room = require("../../models/room.model");
const { withRoomLock } = require("../roomLock");
const { PLAYER_POPULATE, findPlayer } = require("../roomUtils");
const { decideWinner, isBa3atiTeam } = require("../engine/rules");
const H = require("./shared");
const R = require("./rules.game");
const phases = require("./phases.game");
const { logOf } = require("../gameRecord.game");

const replyOf = (ack) => (typeof ack === "function" ? ack : () => {});
const finishGame = (io, room, win, endedBy) => require("../results.game").finishGame(io, room, win, endedBy);

async function loadWalking(roomId) {
  const room = await Room.findOne({ roomId }).populate(PLAYER_POPULATE);
  if (!room || room.status !== "playing" || room.mode !== "hella" || room.gamePhase !== "walk") return null;
  return room;
}

const aliveIn = (room, userId) => {
  const p = findPlayer(room, userId);
  return p && p.status === "alive" ? p : null;
};

function kill(io, sim, who, msg, ack) {
  const reply = replyOf(ack);
  const target = msg && msg.target;
  if (!Number.isInteger(target)) return reply({ ok: false, reason: "bad_target" });
  const pre = sim.checkKill(who.userId, target);
  if (!pre.ok) return reply(pre);

  return withRoomLock(who.roomId, async () => {
    const check = sim.checkKill(who.userId, target);
    if (!check.ok) return reply(check);
    const room = await loadWalking(who.roomId);
    const killer = room && aliveIn(room, who.userId);
    const victim = room && aliveIn(room, check.victim.userId);
    if (!killer || !victim || !isBa3atiTeam(killer.roleId) || isBa3atiTeam(victim.roleId)) {
      return reply({ ok: false, reason: "not_allowed" });
    }
    const shields = room.hella.shields || [];
    if (shields.includes(check.victim.userId)) {
      room.hella.shields = shields.filter((id) => id !== check.victim.userId);
      room.actionLog.push(logOf(room, "hellaKillBlocked", who.userId, check.victim.userId).actionLog);
      await room.save();
      sim.applyShieldBlock(check.killer, check.victim);
      return reply({ ok: false, reason: "shielded", readyAt: check.killer.killReadyAt });
    }

    const x = Math.round(check.victim.x);
    const y = Math.round(check.victim.y);
    victim.status = "dead";
    killer.kills = (killer.kills || 0) + 1;
    room.actionLog.push(logOf(room, "hellaKill", who.userId, check.victim.userId).actionLog);
    room.hella.bodies.push({ player: check.victim.userId, x, y, zone: H.zoneAt(sim.level, x, y), at: new Date() });

    const win = decideWinner(room.players.filter((p) => p.player && p.status === "alive"), { parity: true });
    if (win) {
      sim.applyKill(check.killer, check.victim);
      await finishGame(io, room, win, "kill");
      return reply({ ok: true, win });
    }
    await room.save();
    sim.applyKill(check.killer, check.victim);
    reply({ ok: true, readyAt: check.killer.killReadyAt });
  });
}

function report(io, sim, who, _msg, ack) {
  const reply = replyOf(ack);
  if (!sim.bodyNear(who.userId)) return reply({ ok: false, reason: "no_body" });
  return withRoomLock(who.roomId, async () => {
    const body = sim.bodyNear(who.userId);
    const room = body && (await loadWalking(who.roomId));
    if (!room || !aliveIn(room, who.userId)) return reply({ ok: false, reason: "no_body" });
    await phases.startMeeting(io, room, { reason: "body", by: who.userId, found: body.victimId });
    reply({ ok: true });
  });
}

function drum(io, sim, who, _msg, ack) {
  const reply = replyOf(ack);
  if (!sim.nearDrum(who.userId)) return reply({ ok: false, reason: "too_far" });
  return withRoomLock(who.roomId, async () => {
    const room = sim.nearDrum(who.userId) && (await loadWalking(who.roomId));
    if (!room || !aliveIn(room, who.userId)) return reply({ ok: false, reason: "not_allowed" });
    if (room.hella.drumUsedBy.includes(who.userId)) return reply({ ok: false, reason: "used" });
    room.hella.drumUsedBy.push(who.userId);
    await phases.startMeeting(io, room, { reason: "drum", by: who.userId });
    reply({ ok: true });
  });
}

function shield(_io, sim, who, msg, ack) {
  const reply = replyOf(ack);
  const target = msg && msg.target;
  if (!Number.isInteger(target)) return reply({ ok: false, reason: "bad_target" });
  const pre = sim.checkShield(who.userId, target);
  if (!pre.ok) return reply(pre);
  return withRoomLock(who.roomId, async () => {
    const check = sim.checkShield(who.userId, target);
    if (!check.ok) return reply(check);
    const room = await loadWalking(who.roomId);
    const omda = room && aliveIn(room, who.userId);
    if (!omda || omda.roleId !== R.OMDA || !aliveIn(room, check.target.userId)) return reply({ ok: false, reason: "not_allowed" });
    if ((room.hella.shieldUsedBy || []).includes(who.userId)) return reply({ ok: false, reason: "used" });
    room.hella.shieldUsedBy.push(who.userId);
    room.actionLog.push(logOf(room, "hellaShield", who.userId, check.target.userId).actionLog);
    if (!room.hella.shields.includes(check.target.userId)) room.hella.shields.push(check.target.userId);
    await room.save();
    sim.applyShield(check.omda, check.target);
    reply({ ok: true });
  });
}

// Lamps live in sim memory only, like cooldowns: no Mongo, no room lock.
function lamp(_io, sim, who, msg, ack) {
  replyOf(ack)(sim.useLamp(who.userId, msg && msg.lamp));
}

// A long chore is sent as { long: id }, a short one as { station: id }.
const longIdOf = (msg) => (msg && typeof msg.long === "string" ? msg.long : null);

function choreStart(_io, sim, who, msg, ack) {
  const long = longIdOf(msg);
  if (long) {
    const res = sim.longStart(who.userId, long);
    if (res.reason === "done") sim.resendMatch(who.userId);
    return replyOf(ack)(res);
  }
  // game: the client shows a mini-game, which is the work itself (older apps hold the button instead).
  const game = !!(msg && msg.game === true);
  const refused = sim.choreStart(who.userId, msg && msg.station, Date.now(), game);
  if (!refused) return replyOf(ack)({ ok: true, holdMs: game ? H.GAME_HOLD_MS : H.CHORE_HOLD_MS });
  // A missed choreDone reply leaves the client showing a done chore as open: resync it.
  if (refused === "done") sim.resendMatch(who.userId);
  replyOf(ack)({ ok: false, reason: refused });
}

function longDone(io, sim, who, id, reply) {
  if (!sim.longReady(who.userId, id)) return reply({ ok: false, reason: "not_ready" });
  return withRoomLock(who.roomId, async () => {
    if (!sim.longReady(who.userId, id)) return reply({ ok: false, reason: "not_ready" });
    const room = await loadWalking(who.roomId);
    const chore = room && room.hella.chores.find((c) => c.player === who.userId && c.long === id);
    if (!chore || chore.done || (chore.step || 0) !== sim.longStep(who.userId, id)) return reply({ ok: false, reason: "not_allowed" });
    const next = R.advanceLong(sim.level, id, chore.step || 0, Date.now());
    chore.step = next.step;
    chore.readyAt = next.readyAt ? new Date(next.readyAt) : null;
    chore.done = next.done;
    const progress = R.choreProgress(room.hella.chores);
    if (next.done && !chore.fake && R.choresComplete(room.hella.chores)) {
      sim.markLongStep(who.userId, id, next);
      await finishGame(io, room, "2", "chores");
      return reply({ ok: true, ...next, progress, win: "2" });
    }
    await room.save();
    sim.markLongStep(who.userId, id, next);
    if (next.done && !chore.fake) sim.setProgress(progress);
    reply({ ok: true, ...next, progress });
  });
}

function choreDone(io, sim, who, msg, ack) {
  const reply = replyOf(ack);
  const long = longIdOf(msg);
  if (long) return longDone(io, sim, who, long, reply);
  const station = msg && msg.station;
  if (!sim.choreReady(who.userId, station)) return reply({ ok: false, reason: "not_ready" });
  return withRoomLock(who.roomId, async () => {
    if (!sim.choreReady(who.userId, station)) return reply({ ok: false, reason: "not_ready" });
    const room = await loadWalking(who.roomId);
    const chore = room && room.hella.chores.find((c) => c.player === who.userId && c.station === station);
    if (!chore || chore.done) return reply({ ok: false, reason: "not_allowed" });
    chore.done = true;
    const progress = R.choreProgress(room.hella.chores);
    if (!chore.fake && R.choresComplete(room.hella.chores)) {
      sim.markChoreDone(who.userId, station);
      await finishGame(io, room, "2", "chores");
      return reply({ ok: true, progress, win: "2" });
    }
    await room.save();
    sim.markChoreDone(who.userId, station);
    if (!chore.fake) sim.setProgress(progress);
    reply({ ok: true, progress });
  });
}

module.exports = { kill, report, drum, shield, lamp, choreStart, choreDone };
