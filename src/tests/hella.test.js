// Tests always run on the built-in placeholder map, never a locally built pack.
process.env.HELLA_PACKS_DIR = require("path").join(__dirname, "no-such-packs");
const test = require("node:test");
const assert = require("node:assert/strict");
const H = require("../api/game/hella/shared");
const { HellaSim } = require("../api/game/hella/sim.game");

const L = H.placeholderLevel();
const solid = L.solid;
const { issueTicket, consumeTicket, TICKET_TTL_MS } = require("../api/game/hella/ticket.game");

function fakeSocket() {
  const s = { sent: [], disconnected: false };
  s.emit = (event, data) => s.sent.push({ event, data });
  s.volatile = { emit: s.emit };
  s.disconnect = () => {
    s.disconnected = true;
  };
  s.last = (event) => [...s.sent].reverse().find((m) => m.event === event)?.data;
  return s;
}

function newSim() {
  const roomEvents = [];
  const sim = new HellaSim("r1", { toRoom: (e, d) => roomEvents.push({ e, d }) });
  return { sim, roomEvents };
}

// Finds an open tile from (tx, ty) going right, for wall tests.
function firstWallRightOf(tx, ty) {
  for (let x = tx; x < H.MAP_W; x++) if (H.isSolid(solid, x, ty)) return x;
  return -1;
}

test("spawn points are standable", () => {
  for (let i = 0; i < 15; i++) {
    const p = H.spawnPoint(L, i);
    assert.ok(H.canStand(solid, p.x, p.y), `spawn ${i}`);
  }
});

test("a walk at normal speed is accepted", () => {
  const { sim } = newSim();
  const sock = fakeSocket();
  const t0 = 1_000_000;
  const p = sim.join(sock, { userId: "u1", name: "a" }, t0);
  sim.tick(t0);
  let x = p.x;
  for (let i = 1; i <= 10; i++) {
    x += (H.SPEED * 0.1) * 0.95;
    const ok = sim.input(sock, { x, y: p.y, seq: i }, t0 + i * 100);
    if (!ok) break;
  }
  assert.ok(p.x > H.spawnPoint(L, 0).x + H.SPEED * 0.5, "moved at least half a second of travel");
  sim.stop();
});

test("a teleport is rejected with a correction", () => {
  const { sim } = newSim();
  const sock = fakeSocket();
  const t0 = 1_000_000;
  const p = sim.join(sock, { userId: "u1", name: "a" }, t0);
  const start = { x: p.x, y: p.y };
  const ok = sim.input(sock, { x: p.x + 10 * H.TILE, y: p.y, seq: 1 }, t0 + 100);
  assert.equal(ok, false);
  assert.deepEqual({ x: p.x, y: p.y }, start);
  assert.deepEqual(sock.last("correct"), { x: start.x, y: start.y, seq: 1 });
  sim.stop();
});

test("late packets arriving together still pass (movement budget)", () => {
  const { sim } = newSim();
  const sock = fakeSocket();
  const t0 = 1_000_000;
  const p = sim.join(sock, { userId: "u1", name: "a" }, t0);
  const step = H.SPEED * 0.1;
  // Player idles 400ms, then three 100ms steps arrive in the same millisecond.
  const at = t0 + 400;
  assert.ok(sim.input(sock, { x: p.x + step, y: p.y, seq: 1 }, at));
  assert.ok(sim.input(sock, { x: p.x + step, y: p.y, seq: 2 }, at));
  assert.ok(sim.input(sock, { x: p.x + step, y: p.y, seq: 3 }, at));
  sim.stop();
});

test("walking into a wall is rejected", () => {
  const { sim } = newSim();
  const sock = fakeSocket();
  const t0 = 1_000_000;
  const p = sim.join(sock, { userId: "u1", name: "a" }, t0);
  const ty = Math.floor(p.y / H.TILE);
  const wallX = firstWallRightOf(Math.floor(p.x / H.TILE), ty);
  assert.ok(wallX > 0);
  // Stand just left of the wall, then step into it.
  p.x = (wallX - 1) * H.TILE + H.TILE / 2;
  const ok = sim.input(sock, { x: wallX * H.TILE + H.TILE / 2, y: p.y, seq: 1 }, t0 + 1000);
  assert.equal(ok, false);
  assert.ok(sock.last("correct"));
  sim.stop();
});

test("stale or malformed input is ignored", () => {
  const { sim } = newSim();
  const sock = fakeSocket();
  const t0 = 1_000_000;
  const p = sim.join(sock, { userId: "u1", name: "a" }, t0);
  assert.ok(sim.input(sock, { x: p.x + 4, y: p.y, seq: 5 }, t0 + 100));
  assert.equal(sim.input(sock, { x: p.x + 4, y: p.y, seq: 5 }, t0 + 200), false);
  assert.equal(sim.input(sock, { x: "1", y: p.y, seq: 6 }, t0 + 300), false);
  assert.equal(sim.input(sock, null, t0 + 300), false);
  assert.equal(sim.input(fakeSocket(), { x: 1, y: 1, seq: 9 }, t0 + 300), false);
  sim.stop();
});

test("snapshots include only players in view", () => {
  const { sim } = newSim();
  const a = fakeSocket();
  const b = fakeSocket();
  const c = fakeSocket();
  const t0 = 1_000_000;
  sim.join(a, { userId: "a", name: "a" }, t0);
  const pb = sim.join(b, { userId: "b", name: "b" }, t0);
  const pc = sim.join(c, { userId: "c", name: "c" }, t0);
  pc.x = pb.x + (H.VIEW_HALF_W_TILES + 5) * H.TILE; // far to the side of everyone
  sim.tick(t0 + 100);
  const seenByA = a.last("snap").p.map((e) => e[0]);
  assert.ok(seenByA.includes(pb.idx));
  assert.ok(!seenByA.includes(pc.idx));
  sim.stop();
});

test("a second socket for the same user takes over the player", () => {
  const { sim, roomEvents } = newSim();
  const s1 = fakeSocket();
  const s2 = fakeSocket();
  sim.join(s1, { userId: "u", name: "a" });
  sim.join(s2, { userId: "u", name: "a" });
  assert.equal(sim.size, 1);
  assert.equal(s1.disconnected, true);
  sim.leave(s1); // the old socket's disconnect must not remove the player
  assert.equal(sim.size, 1);
  sim.leave(s2);
  assert.equal(sim.size, 0);
  assert.ok(roomEvents.some((e) => e.e === "roster"));
});

test("tickets are single-use and expire", () => {
  const t0 = 5_000_000;
  const t = issueTicket({ userId: "u", roomId: "r", name: "n" }, t0);
  assert.deepEqual(consumeTicket(t, t0 + 1), { userId: "u", roomId: "r", name: "n" });
  assert.equal(consumeTicket(t, t0 + 2), null);
  const t2 = issueTicket({ userId: "u", roomId: "r", name: "n" }, t0);
  assert.equal(consumeTicket(t2, t0 + TICKET_TTL_MS + 1), null);
  assert.equal(consumeTicket(undefined), null);
});

test("sound is quieter through a wall", () => {
  const me = { x: 5 * H.TILE, y: 5 * H.TILE };
  const open = H.computeNearby(H.emptyGrid(H.MAP_W, H.MAP_H), me, [
    { id: "o", x: me.x + 3 * H.TILE, y: me.y },
  ]);
  const walled = H.emptyGrid(H.MAP_W, H.MAP_H);
  walled.cells[5 * H.MAP_W + 6] = 1;
  const blocked = H.computeNearby(walled, me, [{ id: "o", x: me.x + 3 * H.TILE, y: me.y }]);
  assert.ok(Math.abs(blocked[0].volume - open[0].volume / 2) <= 0.01);
  const far = H.computeNearby(walled, me, [{ id: "f", x: me.x + 20 * H.TILE, y: me.y }]);
  assert.equal(far.length, 0);
});
