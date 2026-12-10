// Local only: plays one full الحلة match with bot players (real guest accounts).
// usage: node scripts/hella-match-bots.js [players=7] [url=http://localhost:3009]
// HELLA_JOIN_ROOM=<roomId>: the bots join that room instead and wait for its host to start.
// HELLA_BOTS_PASSIVE=1: bots only wander between places (no kills, chores or reports).
const { io } = require("socket.io-client");
const H = require("../src/api/game/hella/shared");

const N = Number(process.argv[2] || 7);
const URL = process.argv[3] || "http://localhost:3009";
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(URL)) {
  console.error("refusing a non-local server");
  process.exit(1);
}

// Replaced by the published pack's map when the server has one.
let LEVEL = H.placeholderLevel();
let PACK_VERSION = 0;
const STEP = (H.SPEED * H.TICK_MS) / 1000;
const log = (...a) => console.log(`[${((Date.now() - T0) / 1000).toFixed(1)}s]`, ...a);
const T0 = Date.now();
const stats = { kills: 0, reports: 0, chores: 0, corrections: 0, shields: 0, blocked: 0, printsSeen: 0, meetings: [], rejected: {} };

// Per level: bit 1 = a body can walk straight to the tile on the right, bit 2 = to the tile below.
// Open tiles alone aren't enough: a thin post between two tile centres would hold a bot there forever.
let edges = null;
function edgesOf(level) {
  if (edges && edges.level === level) return edges.bits;
  const bits = new Uint8Array(level.w * level.h);
  const clear = (ax, ay, bx, by) => {
    for (let i = 0; i <= 8; i++) if (!H.canStand(level.collide, ax + ((bx - ax) * i) / 8, ay + ((by - ay) * i) / 8)) return false;
    return true;
  };
  for (let ty = 0; ty < level.h; ty++)
    for (let tx = 0; tx < level.w; tx++) {
      const cx = H.tileCenter(tx);
      const cy = H.tileCenter(ty);
      if (tx + 1 < level.w && clear(cx, cy, cx + H.TILE, cy)) bits[ty * level.w + tx] |= 1;
      if (ty + 1 < level.h && clear(cx, cy, cx, cy + H.TILE)) bits[ty * level.w + tx] |= 2;
    }
  edges = { level, bits };
  return bits;
}

/** Tile-centre path over clear edges; over open tiles if that finds none (a start off the grid). */
function bfs(from, to) {
  const bits = edgesOf(LEVEL);
  const W = LEVEL.w;
  const open = (x, y, nx, ny) => {
    if (nx < 0 || ny < 0 || nx >= W || ny >= LEVEL.h) return false;
    if (nx !== x) return bits[y * W + Math.min(x, nx)] & 1;
    return bits[Math.min(y, ny) * W + x] & 2;
  };
  return search(from, to, open) || search(from, to, (_x, _y, nx, ny) => !H.isSolid(LEVEL.solid, nx, ny)) || [];
}

function search(from, to, open) {
  const W = LEVEL.w;
  const key = (x, y) => y * W + x;
  const prev = new Int32Array(LEVEL.w * LEVEL.h).fill(-1);
  const start = key(from.tx, from.ty);
  prev[start] = start;
  const q = [[from.tx, from.ty]];
  while (q.length) {
    const [x, y] = q.shift();
    if (x === to.tx && y === to.ty) break;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx;
      const ny = y + dy;
      if (!open(x, y, nx, ny) || prev[key(nx, ny)] !== -1) continue;
      prev[key(nx, ny)] = key(x, y);
      q.push([nx, ny]);
    }
  }
  if (prev[key(to.tx, to.ty)] === -1) return null;
  const path = [];
  for (let k = key(to.tx, to.ty); k !== start; k = prev[k]) path.push({ x: H.tileCenter(k % W), y: H.tileCenter(Math.floor(k / W)) });
  return path.reverse();
}
const tileOf = (p) => ({ tx: Math.floor(p.x / H.TILE), ty: Math.floor(p.y / H.TILE) });

async function register(name, deviceId) {
  const res = await fetch(`${URL}/api/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, deviceId }),
  }).then((r) => r.json());
  return res.data.user.id;
}

class Bot {
  constructor(i, userId, deviceId) {
    this.i = i;
    this.userId = userId;
    this.main = io(URL, { transports: ["websocket"], auth: { deviceId, hella: "1", hellaLong: "1" } });
    this.h = null;
    this.match = null;
    this.me = null;
    this.idx = -1;
    this.others = new Map(); // idx -> {x,y}
    this.bodies = [];
    this.path = [];
    this.goal = null;
    this.choring = null;
    this.busy = false;
    this.seq = 0;
  }

  async ticket() {
    const res = await this.main.timeout(5000).emitWithAck("hellaTicket", null);
    if (!res.ok) throw new Error(`ticket ${res.reason}`);
    return res.ticket;
  }

  async connectHella() {
    const ticket = await this.ticket();
    this.h = io(`${URL}/hella`, { transports: ["websocket"], auth: { ticket }, reconnection: false });
    this.h.on("welcome", (w) => {
      this.idx = w.you;
      this.me = { x: w.x, y: w.y };
    });
    this.h.on("teleport", (t) => {
      this.me = { x: t.x, y: t.y };
      this.path = [];
      this.choring = null;
    });
    this.h.on("correct", (c) => {
      stats.corrections++;
      this.me = { x: c.x, y: c.y };
      this.path = [];
    });
    this.h.on("match", (m) => (this.match = m));
    this.h.on("phase", ({ phase }) => {
      if (this.match) this.match.phase = phase;
      this.choring = null;
    });
    this.h.on("died", () => log(`bot${this.i} died`));
    this.h.on("snap", (s) => {
      this.others = new Map(s.p.filter((e) => !e[3]).map(([i, x, y]) => [i, { x, y }]));
      this.bodies = (s.b || []).map(([i, x, y]) => ({ i, x, y }));
      if (s.f) stats.printsSeen = Math.max(stats.printsSeen, s.f.length);
    });
    this.timer = setInterval(() => this.step(), H.TICK_MS);
  }

  emit(event, msg) {
    if (this.busy) return;
    this.busy = true;
    this.h.timeout(5000).emitWithAck(event, msg).then(
      (res) => {
        this.busy = false;
        if (!res.ok) stats.rejected[`${event}:${res.reason}`] = (stats.rejected[`${event}:${res.reason}`] || 0) + 1;
        this.onAck(event, msg, res);
      },
      () => (this.busy = false),
    );
  }

  onAck(event, msg, res) {
    if (event === "kill" && res.reason === "shielded") {
      stats.blocked++;
      log(`bot${this.i} kill on #${msg.target} hit العمدة's shield`);
    }
    if (event === "shield" && res.ok) {
      stats.shields++;
      log(`bot${this.i} (العمدة) shielded #${msg.target}`);
    }
    if (!res.ok) {
      if (event === "choreDone" || event === "choreStart") this.choring = null;
      return;
    }
    if (event === "kill") {
      stats.kills++;
      log(`bot${this.i} killed #${msg.target}`);
    }
    if (event === "report") stats.reports++;
    if (event === "choreStart") this.choring = { at: Date.now(), holdMs: res.holdMs ?? H.CHORE_HOLD_MS };
    if (event === "choreDone" && msg.long) {
      this.choring = null;
      const c = (this.match.long || []).find((x) => x.id === msg.long);
      if (c) Object.assign(c, { step: res.step, readyAt: res.readyAt || 0, done: res.done });
      if (res.done) stats.chores++;
      log(`bot${this.i} long ${msg.long} → step ${res.step}${res.done ? " done" : ""}`, res.progress ? `${res.progress.done}/${res.progress.total}` : "");
    } else if (event === "choreDone") {
      stats.chores++;
      this.choring = null;
      const c = this.match.chores.find((x) => x.station === msg.station);
      if (c) c.done = true;
      if (res.progress) log(`bot${this.i} chore ${msg.station} → ${res.progress.done}/${res.progress.total}`);
    }
  }

  walkTo(target) {
    const t = tileOf(target);
    if (!this.goal || this.goal.tx !== t.tx || this.goal.ty !== t.ty || this.path.length === 0) {
      this.goal = t;
      this.path = bfs(tileOf(this.me), t);
    }
    // Walks like the app: moveBody slides round the corners that tile-centre paths clip.
    let budget = STEP;
    while (budget > 0 && this.path.length) {
      const wp = this.path[0];
      const d = Math.hypot(wp.x - this.me.x, wp.y - this.me.y);
      if (d < 1) {
        this.path.shift();
        continue;
      }
      const k = Math.min(1, budget / d);
      const to = H.moveBody(LEVEL.collide, this.me.x, this.me.y, (wp.x - this.me.x) * k, (wp.y - this.me.y) * k);
      const moved = Math.hypot(to.x - this.me.x, to.y - this.me.y);
      this.me = to;
      budget -= k * d;
      if (moved < 0.5) break;
    }
    this.h.emit("input", { x: Math.round(this.me.x), y: Math.round(this.me.y), seq: ++this.seq });
    this.me = { x: Math.round(this.me.x), y: Math.round(this.me.y) };
  }

  step() {
    const m = this.match;
    if (!m || m.phase !== "walk" || !this.me) return;
    if (process.env.HELLA_BOTS_PASSIVE === "1") {
      const spots = [LEVEL.drum, ...LEVEL.stations];
      if (!this.wander || Math.hypot(H.posOf(this.wander).x - this.me.x, H.posOf(this.wander).y - this.me.y) < H.TILE)
        this.wander = spots[Math.floor(Math.random() * spots.length)];
      return this.walkTo(H.posOf(this.wander));
    }
    const ba3ati = m.role === "ba3ati" && m.alive;

    if (ba3ati) {
      const prey = [...this.others.entries()]
        .filter(([i]) => !m.partners.includes(i))
        .map(([i, p]) => ({ i, p, d: Math.hypot(p.x - this.me.x, p.y - this.me.y) }))
        .sort((a, b) => a.d - b.d)[0];
      const ready = Date.now() >= (m.killReadyAt || 0) + 50;
      if (prey && ready && prey.d <= H.KILL_RANGE_TILES * H.TILE - 4) return this.emit("kill", { target: prey.i });
      if (prey && ready) return this.walkTo(prey.p);
      return this.walkTo(H.posOf(LEVEL.stations[this.i % LEVEL.stations.length]));
    }

    if (m.alive && m.role === "omda" && !m.shieldUsed) {
      const near = [...this.others.entries()].find(([, p]) => Math.hypot(p.x - this.me.x, p.y - this.me.y) <= H.SHIELD_RANGE_TILES * H.TILE - 4);
      if (near) return this.emit("shield", { target: near[0] });
    }
    if (m.alive && this.bodies.some((b) => Math.hypot(b.x - this.me.x, b.y - this.me.y) <= H.REPORT_RANGE_TILES * H.TILE - 4)) {
      return this.emit("report", {});
    }
    // Short chores first, then the long one step by step (waiting at the oven for the bread).
    const next = m.chores.find((c) => !c.done);
    const long = next ? null : (m.long || []).find((c) => !c.done);
    if (!next && !long) return this.walkTo(H.posOf(LEVEL.drum));
    const msg = next ? { station: next.station } : { long: long.id };
    const st = H.posOf(next ? H.stationById(LEVEL, next.station) : H.longSteps(LEVEL, long.id)[long.step]);
    if (Math.hypot(st.x - this.me.x, st.y - this.me.y) > H.TILE / 2) return this.walkTo(st);
    if (long && Date.now() < (long.readyAt || 0)) return;
    if (!this.choring) return this.emit("choreStart", msg);
    if (Date.now() - this.choring.at >= this.choring.holdMs + 150) this.emit("choreDone", msg);
  }
}

async function loadPack() {
  const res = await fetch(`${URL}/hella-packs/manifest.json`);
  if (!res.ok) return log("no content pack published: placeholder map");
  const manifest = await res.json();
  const tiled = await fetch(`${URL}/hella-packs/v${manifest.packVersion}/${manifest.map}`).then((r) => r.json());
  LEVEL = H.levelFromTiled(tiled);
  PACK_VERSION = manifest.packVersion;
  log(`pack v${PACK_VERSION} loaded over HTTP: ${LEVEL.w}x${LEVEL.h}, ${LEVEL.stations.length} stations`);
}

/** Join mode: report the pack, then play every game the human host starts, until killed. */
async function playAsGuests(bots, roomId) {
  log(`${bots.length} bots in room ${roomId}; start the game from the app`);
  const ready = async () => {
    if (!PACK_VERSION) return;
    for (const b of bots) await b.main.timeout(5000).emitWithAck("hellaReady", { packVersion: PACK_VERSION });
  };
  await ready();
  const host = bots[0];
  host.main.on("hellaStarted", async () => {
    log("game started");
    for (const b of bots) {
      clearInterval(b.timer);
      b.h?.close();
      b.match = null;
      await b.connectHella();
    }
  });
  host.main.on("hellaPhase", ({ phase }) => log(`phase ${phase}`));
  host.main.on("phaseTimer", ({ phase, duration }) => {
    if (phase !== "voting") return;
    // Vote late, so the human sees the screen fill up.
    setTimeout(() => {
      for (const b of bots) {
        const m = b.match;
        if (!m || !m.alive) continue;
        const targets = bots.filter((o) => o !== b && o.match?.alive && !(m.role === "ba3ati" && m.partners.includes(o.idx)));
        const t = targets[Math.floor(Math.random() * targets.length)];
        if (t && Math.random() < 0.8) b.main.emit("vote", { roomId, targetId: t.userId, playerId: b.userId });
      }
    }, Math.min(8000, ((duration || 20) * 1000) / 2));
  });
  host.main.on("gameOver", ({ win }) => {
    log("GAME OVER", win);
    setTimeout(ready, 3000);
  });
}

(async () => {
  await loadPack();
  const bots = [];
  for (let i = 0; i < N; i++) {
    const deviceId = `hella-bot-${T0}-${i}`;
    const userId = await register(`بوت ${i}`, deviceId);
    log(`registered bot${i}`);
    const b = new Bot(i, userId, deviceId);
    await new Promise((r) => b.main.once("connect", r));
    bots.push(b);
  }
  const host = bots[0];
  const joinRoom = process.env.HELLA_JOIN_ROOM;
  let roomId = joinRoom;
  if (!joinRoom) {
    host.main.emit("createRoom", host.userId);
    const { room } = await new Promise((r) => host.main.once("roomCreated", r));
    roomId = room.roomId;
    log(`room ${roomId} created`);
  }
  for (const b of joinRoom ? bots : bots.slice(1)) {
    b.main.emit("joinRoom", { roomId, player: b.userId });
    await new Promise((r, j) => {
      b.main.once("roomJoined", r);
      b.main.once("joinError", (e) => j(new Error(e.message)));
    });
  }
  // Optional seat for a real client (the WebView harness): writes its ticket once the game starts.
  const extraFile = process.env.HELLA_EXTRA_TICKET_FILE;
  let extra = null;
  if (extraFile) {
    const deviceId = `hella-human-${T0}`;
    const userId = await register("مختبر", deviceId);
    const main = io(URL, { transports: ["websocket"], auth: { deviceId, hella: "1", hellaLong: "1" } });
    await new Promise((r) => main.once("connect", r));
    main.emit("joinRoom", { roomId, player: userId });
    await new Promise((r) => main.once("roomJoined", r));
    extra = { main, userId };
  }
  if (joinRoom) return playAsGuests(bots, roomId);
  const mode = await host.main.timeout(5000).emitWithAck("hellaSetMode", { mode: "hella" });
  log(`room ${roomId}, ${N} players, setMode`, mode);

  let roles = null;
  const done = new Promise((resolve) => {
    host.main.on("gameOver", ({ win, room: r }) => resolve({ win, rounds: r.roundNumber, alive: r.players.filter((p) => p.status === "alive").length }));
    setTimeout(() => resolve({ win: "timeout" }), 12 * 60 * 1000);
  });
  host.main.on("hellaStarted", ({ room: r }) => {
    roles = r.players.map((p) => p.roleId);
    log(`started on pack v${r.hella.packVersion}, roles`, roles.join(","), "progress", JSON.stringify(r.hella.progress), "chores leaked:", "chores" in r.hella);
  });
  host.main.on("hellaPhase", ({ phase, room: r }) => {
    const m = r.hella.meeting;
    if (phase === "meeting") stats.meetings.push(m.reason);
    log(`phase ${phase}` + (phase === "meeting" ? ` reason=${m.reason} found=${m.found ? "yes" : "-"} zone=${m.zone} victims=${m.victims.length}` : ""), `progress ${r.hella.progress.done}/${r.hella.progress.total}`);
    if (phase === "discussion") {
      for (const b of bots) b.main.emit("skipDiscussion", { roomId, playerId: b.userId }, () => {});
    }
  });
  host.main.on("phaseTimer", ({ phase }) => {
    if (phase !== "voting") return;
    setTimeout(async () => {
      for (const b of bots) {
        const m = b.match;
        if (!m || !m.alive) continue;
        const targets = bots.filter((o) => o !== b && o.match?.alive && !(m.role === "ba3ati" && m.partners.includes(o.idx)));
        const t = targets[Math.floor(Math.random() * targets.length)];
        if (t) b.main.emit("vote", { roomId, targetId: t.userId, playerId: b.userId });
      }
    }, 500);
  });
  host.main.on("vote-res", ({ eliminated }) => log("vote result, eliminated:", eliminated ? "yes" : "no"));

  if (PACK_VERSION) {
    // Nobody has reported the pack yet: the start must be refused.
    host.main.emit("startGame", { roomId });
    const err = await Promise.race([
      new Promise((r) => host.main.once("startGameError", r)),
      new Promise((r) => setTimeout(() => r(null), 3000)),
    ]);
    log("start before everyone has the pack:", err ? `refused (${err.hellaWaiting?.length} waiting)` : "NOT REFUSED");
    for (const b of bots) {
      const res = await b.main.timeout(5000).emitWithAck("hellaReady", { packVersion: PACK_VERSION });
      if (!res.ok) throw new Error(`hellaReady ${res.reason}`);
    }
    if (extra) await extra.main.timeout(5000).emitWithAck("hellaReady", { packVersion: PACK_VERSION });
  }
  host.main.emit("startGame", { roomId });
  await new Promise((r) => host.main.once("hellaStarted", r));
  for (const b of bots) await b.connectHella();
  if (extra) {
    const t = await extra.main.timeout(5000).emitWithAck("hellaTicket", null);
    require("fs").writeFileSync(extraFile, JSON.stringify({ roomId, userId: extra.userId, ticket: t.ticket }));
    log("extra seat ticket written");
  }

  const result = await done;
  log("GAME OVER", JSON.stringify(result), JSON.stringify(stats));
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
