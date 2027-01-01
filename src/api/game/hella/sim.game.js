const H = require("./shared");
const { currentLevel, levelFor } = require("./level.game");
const { isBa3atiTeam } = require("../engine/rules");
const { OMDA, JENABU } = require("./rules.game");
const { PET_MEETS, PET_MEET_MS, petKind } = require("../../services/hellaItems");

// Positions, bodies, cooldowns and chore timers live only in memory: never in
// Mongo, never under withRoomLock. A restart turns the walk into a meeting.
const MAX_INPUTS_PER_SEC = 30;
const CHORE_SLACK_MS = 300;
const PET_MEET_TILES = 2.2; // owners this close: their pets may meet
const PET_MEET_CHANCE = 0.7; // per encounter; a pair that passed rolls again after PET_REROLL_MS
const PET_REROLL_MS = 6000;
const PET_PAIR_REST_MS = 30000;

class HellaSim {
  constructor(roomId, emitter) {
    this.roomId = roomId;
    this.emitter = emitter; // { toRoom(event, data) }
    this.players = new Map(); // userId -> player
    this.nextIdx = 0;
    this.timer = null;
    // null: free walking (lobby, dev bots). Otherwise { phase, endsAt, progress }.
    this.match = null;
    this.bodies = new Map(); // victim userId -> { idx, x, y }
    this.shields = new Set(); // shielded userIds (mirror of room.hella.shields)
    this.footprints = []; // Ba3ati steps, oldest first: { x, y, a, at }
    this.lampsOut = new Set(); // indexes into level.lamps; every walk starts with all of them lit
    this.level = currentLevel();
  }

  get size() {
    return this.players.size;
  }

  get connected() {
    let n = 0;
    for (const p of this.players.values()) if (p.socket) n++;
    return n;
  }

  newPlayer(userId, name, now) {
    const idx = this.nextIdx++;
    const spawn = H.spawnPoint(this.level, idx);
    const p = {
      idx,
      userId,
      name,
      x: spawn.x,
      y: spawn.y,
      seq: 0,
      budget: (H.SPEED * H.MAX_BANKED_MS) / 1000,
      lastAt: now,
      socket: null,
      inputWindowStart: now,
      inputCount: 0,
      roleId: null,
      alive: true,
      spectator: false, // a ghost with no role and no actions, never part of the match
      chores: [],
      longs: [], // [{ id, step, readyAt, done }]
      held: {}, // long chore id -> ms already held (hold chores), kept across walks
      killReadyAt: 0,
      lampReadyAt: 0,
      chore: null, // while holding: { station, at } or { long, step, at, need, hold }
      shieldUsed: false,
      lastPrint: null,
      trailUntil: 0, // a Ba3ati leaves prints until then (set by a kill)
    };
    this.players.set(userId, p);
    return p;
  }

  /** Returns the player, or null if this user isn't part of the running match. */
  join(socket, { userId, name, spectator = false }, now = Date.now()) {
    let p = this.players.get(userId);
    if (!p) {
      if (this.match && !spectator) return null;
      p = this.newPlayer(userId, name, now);
      if (spectator) {
        p.spectator = true;
        p.alive = false;
      }
    }
    const old = p.socket;
    p.socket = socket;
    if (old && old !== socket) old.disconnect(true);
    p.seq = 0;
    socket.emit("welcome", {
      you: p.idx,
      x: p.x,
      y: p.y,
      tickMs: H.TICK_MS,
      packVersion: this.level.packVersion || 0,
      now,
    });
    if (this.match) this.sendMatch(p, now);
    this.emitRoster();
    this.start();
    return p;
  }

  leave(socket) {
    const p = this.playerBySocket(socket);
    if (!p) return;
    p.socket = null;
    this.dropChore(p);
    // Match players keep their spot (they can come back and can still be found); free walkers and spectators go.
    if (!this.match || p.spectator) {
      this.players.delete(p.userId);
      this.emitRoster();
    }
    if (this.connected === 0) this.stop();
  }

  // ---- match lifecycle (called by phases.game.js) ----

  /** info: { phase, endsAt, packVersion, players: [{ userId, name, roleId, alive }], chores, progress } */
  setMatch(info, now = Date.now()) {
    if (info.packVersion !== undefined) this.level = levelFor(info.packVersion);
    const ids = new Set(info.players.map((m) => m.userId));
    for (const [userId, p] of this.players) {
      if (!ids.has(userId) && !p.spectator) {
        p.socket?.disconnect(true);
        this.players.delete(userId);
      }
    }
    for (const m of info.players) {
      const p = this.players.get(m.userId) || this.newPlayer(m.userId, m.name, now);
      p.name = m.name || p.name;
      p.character = m.character || "man";
      p.pet = m.pet || null;
      p.color = m.color ?? undefined;
      p.roleId = m.roleId;
      p.alive = m.alive;
      p.shieldUsed = (info.shieldUsedBy || []).includes(m.userId);
      const mine = (info.chores || []).filter((c) => c.player === m.userId);
      p.chores = mine.filter((c) => c.station).map((c) => ({ station: c.station, done: !!c.done }));
      p.longs = mine
        .filter((c) => c.long)
        .map((c) => ({ id: c.long, step: c.step || 0, readyAt: c.readyAt || 0, done: !!c.done }));
    }
    this.shields = new Set(info.shields || []);
    this.match = { phase: info.phase, endsAt: info.endsAt || null, progress: info.progress };
    this.petPairs = new Map(); // "a:b" (player idx) -> when the pair may meet again
    this.emitRoster();
  }

  beginWalk(endsAt, now = Date.now()) {
    if (!this.match) return;
    this.match.phase = "walk";
    this.match.endsAt = endsAt;
    this.bodies.clear();
    this.footprints = [];
    this.lampsOut.clear();
    let ring = 0;
    for (const p of this.players.values()) {
      const spawn = H.spawnPoint(this.level, ring++);
      p.x = spawn.x;
      p.y = spawn.y;
      p.budget = (H.SPEED * H.MAX_BANKED_MS) / 1000;
      p.lastAt = now;
      p.chore = null;
      p.lastPrint = null;
      p.trailUntil = 0;
      p.killReadyAt = now + H.KILL_GRACE_MS;
      p.lampReadyAt = 0;
      if (p.socket) {
        p.socket.emit("teleport", { x: p.x, y: p.y });
        this.sendMatch(p, now);
      }
    }
    this.start();
  }

  /** Meeting, discussion, voting: nobody moves until the next walk. */
  freeze(phase, endsAt = null) {
    if (!this.match) return;
    this.match.phase = phase;
    this.match.endsAt = endsAt;
    this.footprints = [];
    for (const p of this.players.values()) this.dropChore(p);
    this.emitter.toRoom("phase", { phase, endsAt });
  }

  endMatch() {
    this.match = null;
    this.level = currentLevel();
    this.bodies.clear();
    this.shields.clear();
    this.footprints = [];
    this.lampsOut.clear();
    for (const p of this.players.values()) {
      p.roleId = null;
      p.shieldUsed = false;
      p.alive = !p.spectator;
      p.chores = [];
      p.longs = [];
      p.held = {};
      p.chore = null;
      p.trailUntil = 0;
    }
    this.emitter.toRoom("phase", { phase: "over", endsAt: null });
  }

  sendMatch(p, now = Date.now()) {
    if (!this.match) return;
    const ba3ati = isBa3atiTeam(p.roleId);
    p.socket?.emit("match", {
      phase: this.match.phase,
      endsAt: this.match.endsAt,
      role: roleName(p.roleId),
      shieldUsed: p.roleId === OMDA ? p.shieldUsed : undefined,
      alive: p.alive,
      spectator: p.spectator || undefined,
      partners: ba3ati
        ? [...this.players.values()].filter((o) => o !== p && isBa3atiTeam(o.roleId)).map((o) => o.idx)
        : [],
      chores: p.chores,
      // Its own field: older apps read every entry of chores as a station.
      long: p.longs.map((l) => ({ ...l, heldMs: p.held[l.id] || 0 })),
      progress: this.match.progress,
      killReadyAt: ba3ati ? p.killReadyAt : null,
      trailUntil: ba3ati ? p.trailUntil : null,
      lampReadyAt: ba3ati ? p.lampReadyAt : null,
      lampsOut: [...this.lampsOut],
      now,
    });
  }

  setProgress(progress) {
    if (!this.match) return;
    this.match.progress = progress;
    this.emitter.toRoom("progress", progress);
  }

  /** Death outside a kill (voted out, left the game): becomes a ghost, no body. */
  markDead(userId) {
    const p = this.players.get(userId);
    if (!p || !p.alive) return;
    p.alive = false;
    this.dropChore(p);
    if (this.match) this.sendMatch(p);
  }

  // ---- action checks (pure reads of memory; the caller writes Mongo, then applies) ----

  walking() {
    return this.match?.phase === "walk";
  }

  checkKill(killerId, targetIdx, now = Date.now()) {
    const k = this.players.get(killerId);
    if (!this.walking() || !k || !k.alive || !isBa3atiTeam(k.roleId)) return { ok: false, reason: "not_allowed" };
    if (now < k.killReadyAt) return { ok: false, reason: "cooldown", readyAt: k.killReadyAt };
    const v = this.byIdx(targetIdx);
    if (!v || !v.alive || isBa3atiTeam(v.roleId)) return { ok: false, reason: "bad_target" };
    if (!H.withinTiles(k, v, H.KILL_RANGE_TILES)) return { ok: false, reason: "too_far" };
    return { ok: true, killer: k, victim: v, shielded: this.shields.has(v.userId) };
  }

  /** The kill hit a shield: it's used up, and the Ba3ati's cooldown runs as if they'd killed. */
  applyShieldBlock(killer, victim, now = Date.now()) {
    this.shields.delete(victim.userId);
    killer.killReadyAt = now + H.KILL_COOLDOWN_MS;
    this.sendMatch(killer, now);
  }

  checkShield(omdaId, targetIdx) {
    const o = this.players.get(omdaId);
    if (!this.walking() || !o || !o.alive || o.roleId !== OMDA) return { ok: false, reason: "not_allowed" };
    if (o.shieldUsed) return { ok: false, reason: "used" };
    const t = this.byIdx(targetIdx);
    if (!t || t === o || !t.alive) return { ok: false, reason: "bad_target" };
    if (!H.withinTiles(o, t, H.SHIELD_RANGE_TILES)) return { ok: false, reason: "too_far" };
    return { ok: true, omda: o, target: t };
  }

  applyShield(omda, target, now = Date.now()) {
    omda.shieldUsed = true;
    this.shields.add(target.userId);
    this.sendMatch(omda, now);
  }

  applyKill(killer, victim, now = Date.now()) {
    victim.alive = false;
    this.dropChore(victim, now);
    killer.killReadyAt = now + H.KILL_COOLDOWN_MS;
    killer.trailUntil = now + H.TRAIL_MS;
    killer.lastPrint = null;
    const body = { idx: victim.idx, x: Math.round(victim.x), y: Math.round(victim.y) };
    this.bodies.set(victim.userId, body);
    victim.socket?.emit("died", { x: body.x, y: body.y });
    this.sendMatch(victim, now);
    this.sendMatch(killer, now);
    return body;
  }

  /** A lit lamp: a Ba3ati blows it out (then waits). A dark one: anyone living relights it. */
  useLamp(userId, i, now = Date.now()) {
    const p = this.players.get(userId);
    const lamp = Number.isInteger(i) ? this.level.lamps[i] : null;
    if (!this.walking() || !p || !p.alive || !lamp) return { ok: false, reason: "not_allowed" };
    if (!H.withinTiles(p, H.posOf(lamp), H.LAMP_USE_RANGE_TILES)) return { ok: false, reason: "too_far" };
    if (this.lampsOut.has(i)) {
      this.lampsOut.delete(i);
    } else {
      if (!isBa3atiTeam(p.roleId)) return { ok: false, reason: "not_allowed" };
      if (now < p.lampReadyAt) return { ok: false, reason: "cooldown", readyAt: p.lampReadyAt };
      p.lampReadyAt = now + H.LAMP_COOLDOWN_MS;
      this.lampsOut.add(i);
    }
    this.emitter.toRoom("lamps", { out: [...this.lampsOut] });
    return { ok: true, out: this.lampsOut.has(i), readyAt: isBa3atiTeam(p.roleId) ? p.lampReadyAt : undefined };
  }

  bodyNear(userId) {
    const p = this.players.get(userId);
    if (!this.walking() || !p || !p.alive) return null;
    for (const [victimId, b] of this.bodies) {
      if (H.withinTiles(p, b, H.REPORT_RANGE_TILES)) return { victimId, ...b };
    }
    return null;
  }

  nearDrum(userId) {
    const p = this.players.get(userId);
    return !!(this.walking() && p && p.alive && H.withinTiles(p, H.posOf(this.level.drum), H.DRUM_RANGE_TILES));
  }

  /** Ghosts may do chores too, so a death never makes the chore win impossible. Returns null or the refusal reason. */
  choreStart(userId, stationId, now = Date.now(), game = false) {
    const p = this.players.get(userId);
    const s = H.stationById(this.level, stationId);
    if (!this.walking() || !p || !s) return "not_allowed";
    const chore = p.chores.find((c) => c.station === stationId);
    if (!chore) return "not_allowed";
    if (chore.done) return "done";
    if (!H.withinTiles(p, H.posOf(s), H.CHORE_RANGE_TILES)) return "too_far";
    this.dropChore(p, now);
    p.chore = { station: stationId, at: now, need: game ? H.GAME_HOLD_MS : H.CHORE_HOLD_MS };
    return null;
  }

  /** Resends a player's match state, e.g. chores done here that their client missed. */
  resendMatch(userId) {
    const p = this.players.get(userId);
    if (p && this.match) this.sendMatch(p);
  }

  choreReady(userId, stationId, now = Date.now()) {
    const p = this.players.get(userId);
    const s = H.stationById(this.level, stationId);
    if (!this.walking() || !p || !s || !p.chore || p.chore.station !== stationId) return false;
    if (now - p.chore.at < p.chore.need - CHORE_SLACK_MS) return false;
    return H.withinTiles(p, H.posOf(s), H.CHORE_RANGE_TILES);
  }

  markChoreDone(userId, stationId) {
    const p = this.players.get(userId);
    if (!p) return;
    p.chore = null;
    const c = p.chores.find((x) => x.station === stationId);
    if (c) c.done = true;
  }

  /** Starts the current step of a long chore. Returns the ack: { ok, holdMs, step } or { ok: false, reason }. */
  longStart(userId, id, now = Date.now()) {
    const p = this.players.get(userId);
    const lc = H.longChoreById(this.level, id);
    const mine = p && p.longs.find((l) => l.id === id);
    if (!this.walking() || !lc || !mine) return { ok: false, reason: "not_allowed" };
    if (mine.done) return { ok: false, reason: "done" };
    const spot = H.longSteps(this.level, id)[mine.step];
    if (!spot) return { ok: false, reason: "not_allowed" };
    if (!H.withinTiles(p, H.posOf(spot), H.CHORE_RANGE_TILES)) return { ok: false, reason: "too_far" };
    if (lc.kind === "timed" && mine.step > 0 && now < mine.readyAt) return { ok: false, reason: "wait", readyAt: mine.readyAt };
    this.dropChore(p, now);
    const hold = lc.kind === "hold";
    const holdMs = hold ? Math.max(0, lc.holdMs - (p.held[id] || 0)) : H.STEP_HOLD_MS;
    p.chore = { long: id, step: mine.step, at: now, need: holdMs, hold };
    return { ok: true, holdMs, step: mine.step };
  }

  longReady(userId, id, now = Date.now()) {
    const p = this.players.get(userId);
    const c = p && p.chore;
    if (!this.walking() || !c || c.long !== id) return false;
    if (now - c.at < c.need - CHORE_SLACK_MS) return false;
    return H.withinTiles(p, this.choreSpot(p), H.CHORE_RANGE_TILES);
  }

  /** The step the sim has for this long chore (the action checks Mongo agrees). */
  longStep(userId, id) {
    const l = this.players.get(userId)?.longs.find((x) => x.id === id);
    return l ? l.step : -1;
  }

  markLongStep(userId, id, { step, readyAt, done }) {
    const p = this.players.get(userId);
    if (!p) return;
    p.chore = null;
    const l = p.longs.find((x) => x.id === id);
    if (l) Object.assign(l, { step, readyAt: readyAt || 0, done });
    delete p.held[id];
  }

  /** Where the chore in progress is done: its station, or the long chore's current step. */
  choreSpot(p) {
    const c = p.chore;
    if (!c) return null;
    if (c.station) return H.posOf(H.stationById(this.level, c.station));
    return H.posOf(H.longSteps(this.level, c.long)[c.step]);
  }

  /** Stops the chore in progress; a hold chore keeps the time already held. */
  dropChore(p, now = Date.now()) {
    const c = p.chore;
    if (c && c.hold) p.held[c.long] = (p.held[c.long] || 0) + Math.min(c.need, Math.max(0, now - c.at));
    p.chore = null;
  }

  // ---- movement ----

  /** Accepts a client position or answers with a correction. Returns true if accepted. */
  input(socket, msg, now = Date.now()) {
    const p = this.playerBySocket(socket);
    if (!p || !msg) return false;
    const { x, y, seq } = msg;
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isInteger(seq)) return false;
    if (seq <= p.seq) return false;

    if (now - p.inputWindowStart >= 1000) {
      p.inputWindowStart = now;
      p.inputCount = 0;
    }
    if (++p.inputCount > MAX_INPUTS_PER_SEC) return false;

    const maxBank = (H.SPEED * H.MAX_BANKED_MS) / 1000;
    p.budget = Math.min(maxBank, p.budget + (H.SPEED * (now - p.lastAt)) / 1000);
    p.lastAt = now;
    p.seq = seq;

    // Outside the walk phase everyone stays put; the next walk teleports them anyway.
    if (this.match && !this.walking()) return false;

    const dist = Math.hypot(x - p.x, y - p.y);
    // Ghosts drift through walls; they only have to stay on the map.
    const grid = this.level.collide;
    const placed = p.alive
      ? H.canStand(grid, x, y) && H.pathClear(grid, p.x, p.y, x, y)
      : x >= 0 && y >= 0 && x < this.level.w * H.TILE && y < this.level.h * H.TILE;
    const ok = dist <= p.budget + H.MOVE_TOLERANCE_PX && placed;
    if (!ok) {
      socket.emit("correct", { x: p.x, y: p.y, seq });
      return false;
    }
    p.budget = Math.max(0, p.budget - dist);
    if (this.walking() && p.alive && now < p.trailUntil) this.leavePrint(p, x, y, now);
    p.x = x;
    p.y = y;
    // Walking away from a station drops the chore in progress.
    if (p.chore && !H.withinTiles(p, this.choreSpot(p), H.CHORE_RANGE_TILES)) this.dropChore(p, now);
    return true;
  }

  /** A footprint every FOOTPRINT_STEP_PX while a Ba3ati's after-kill trail lasts. */
  leavePrint(p, x, y, now) {
    if (!p.lastPrint) p.lastPrint = { x: p.x, y: p.y };
    const last = p.lastPrint;
    const d = Math.hypot(x - last.x, y - last.y);
    if (d < H.FOOTPRINT_STEP_PX) return;
    const a = Math.round(Math.atan2(y - last.y, x - last.x) * 100) / 100;
    this.footprints.push({ x: Math.round(x), y: Math.round(y), a, at: now });
    p.lastPrint = { x, y };
  }

  /**
   * Snapshot per player, interest-filtered. The living see the living; ghosts
   * see everyone (ghosts flagged with a 4th field). Bodies go to everyone in view.
   */
  tick(now = Date.now()) {
    const all = [...this.players.values()];
    this.petMeets(all, now);
    while (this.footprints.length && now - this.footprints[0].at > H.FOOTPRINT_MS) this.footprints.shift();
    for (const me of all) {
      if (!me.socket) continue;
      const others = [];
      for (const o of all) {
        if (o === me || !H.inView(me, o)) continue;
        if (o.alive) others.push([o.idx, Math.round(o.x), Math.round(o.y)]);
        else if (!me.alive) others.push([o.idx, Math.round(o.x), Math.round(o.y), 1]);
      }
      const snap = { t: now, ack: me.seq, p: others };
      if (this.bodies.size) {
        const b = [];
        for (const body of this.bodies.values()) if (H.inView(me, body)) b.push([body.idx, body.x, body.y]);
        if (b.length) snap.b = b;
      }
      // Footprints, as [x, y, ageMs, angle]: to a living جنابو, and to the Ba3ati so they see their own trail.
      if (this.footprints.length && me.alive && (me.roleId === JENABU || isBa3atiTeam(me.roleId))) {
        const f = [];
        for (const s of this.footprints) if (H.inView(me, s)) f.push([s.x, s.y, now - s.at, s.a]);
        if (f.length) snap.f = f;
      }
      me.socket.volatile.emit("snap", snap);
    }
  }

  /**
   * Pets of living owners standing close may meet. The server picks who and what, so every
   * phone that sees them plays the same meeting ("petMeet" to whoever has either owner in view).
   */
  petMeets(all, now) {
    if (!this.walking()) return;
    const free = all.filter((p) => p.alive && p.pet && PET_MEETS[petKind(p.pet)] && now >= (p.petFreeAt || 0));
    for (let i = 0; i < free.length; i++)
      for (let j = i + 1; j < free.length; j++) {
        const a = free[i];
        const b = free[j];
        if (now < (a.petFreeAt || 0) || now < (b.petFreeAt || 0)) continue;
        if (petKind(a.pet) !== petKind(b.pet) || !H.withinTiles(a, b, PET_MEET_TILES)) continue;
        const key = a.idx < b.idx ? `${a.idx}:${b.idx}` : `${b.idx}:${a.idx}`;
        this.petPairs ??= new Map();
        if (now < (this.petPairs.get(key) || 0)) continue;
        this.petPairs.set(key, now + PET_REROLL_MS);
        if (Math.random() > PET_MEET_CHANCE) continue;
        const kinds = PET_MEETS[petKind(a.pet)];
        const k = kinds[Math.floor(Math.random() * kinds.length)];
        this.petPairs.set(key, now + PET_PAIR_REST_MS);
        a.petFreeAt = b.petFreeAt = now + PET_MEET_MS[k];
        for (const me of all) if (me.socket && (H.inView(me, a) || H.inView(me, b))) me.socket.emit("petMeet", { a: a.idx, b: b.idx, k });
      }
  }

  emitRoster() {
    const players = [...this.players.values()].map((p) => ({
      i: p.idx,
      id: p.userId,
      name: p.name,
      c: p.character || "man",
      k: p.color, // robe colour; missing for ghosts watching
      ...(p.pet ? { lo: { p: p.pet } } : {}),
    }));
    this.emitter.toRoom("roster", { players });
  }

  byIdx(idx) {
    for (const p of this.players.values()) if (p.idx === idx) return p;
    return null;
  }

  playerBySocket(socket) {
    for (const p of this.players.values()) if (p.socket === socket) return p;
    return null;
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => this.tick(), H.TICK_MS);
    this.timer.unref?.();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}

function roleName(roleId) {
  if (!roleId) return null;
  if (isBa3atiTeam(roleId)) return "ba3ati";
  if (roleId === OMDA) return "omda";
  if (roleId === JENABU) return "jenabu";
  return "villager";
}

const sims = new Map(); // roomId -> HellaSim

function getSim(roomId, emitterFactory) {
  let sim = sims.get(roomId);
  if (!sim) {
    sim = new HellaSim(roomId, emitterFactory(roomId));
    sims.set(roomId, sim);
  }
  return sim;
}

/** Free-walk sims go when empty; match sims stay until the match ends. */
function dropSimIfEmpty(roomId) {
  const sim = sims.get(roomId);
  if (sim && !sim.match && sim.size === 0) {
    sim.stop();
    sims.delete(roomId);
  }
}

function dropSim(roomId) {
  const sim = sims.get(roomId);
  if (!sim) return;
  sim.stop();
  sims.delete(roomId);
}

module.exports = { HellaSim, getSim, dropSimIfEmpty, dropSim, sims };
