// Tests always run on the built-in placeholder map, never a locally built pack.
process.env.HELLA_PACKS_DIR = require("path").join(__dirname, "no-such-packs");
const test = require("node:test");
const assert = require("node:assert/strict");
const H = require("../api/game/hella/shared");
const R = require("../api/game/hella/rules.game");
const { HellaSim } = require("../api/game/hella/sim.game");

const L = H.placeholderLevel();

function fakeSocket() {
  const s = { sent: [] };
  s.emit = (event, data) => s.sent.push({ event, data });
  s.volatile = { emit: s.emit };
  s.disconnect = () => {};
  s.last = (event) => [...s.sent].reverse().find((m) => m.event === event)?.data;
  return s;
}

const T0 = 1_000_000;

// A walking match: players[i] = { userId, roleId, alive }. Returns sim + sockets by userId.
function walkingMatch(defs, chores = []) {
  const sim = new HellaSim("r1", { toRoom: () => {} });
  sim.setMatch(
    {
      phase: "walk",
      players: defs.map((d) => ({ userId: d.id, name: d.id, roleId: d.role, alive: d.alive !== false })),
      chores,
      progress: R.choreProgress(chores),
    },
    T0,
  );
  sim.beginWalk(T0 + 180000, T0);
  const sockets = {};
  for (const d of defs) {
    sockets[d.id] = fakeSocket();
    sim.join(sockets[d.id], { userId: d.id, name: d.id }, T0);
  }
  sim.stop();
  return { sim, sockets, p: (id) => sim.players.get(id) };
}

const put = (p, x, y) => {
  p.x = x;
  p.y = y;
};

test("the placeholder level passes the map checks", () => {
  assert.deepEqual(H.checkLevel(L), []);
  const souq = H.posOf(H.stationById(L, "souq"));
  assert.equal(H.zoneAt(L, souq.x, souq.y), "السوق");
  assert.equal(H.zoneAt(L, 20 * H.TILE, 20 * H.TILE), "بيوت الجالوص");
});

test("map contract: broken maps are refused with a reason", () => {
  const good = H.buildPlaceholderMap();
  const without = (pred) => ({ ...good, layers: good.layers.map((l) => (l.name === "places" ? { ...l, objects: l.objects.filter((o) => !pred(o)) } : l)) });
  assert.throws(() => H.levelFromTiled(without((o) => o.class === "drum")), /drum/);
  assert.throws(() => H.levelFromTiled(without((o) => o.class === "station")), /stations/);
  assert.throws(() => H.levelFromTiled({ ...good, tilewidth: 16 }), /32/);
  assert.throws(() => H.levelFromTiled({ ...good, layers: good.layers.filter((l) => l.name !== "walls") }), /walls/);
  // A station walled in is caught by checkLevel.
  const walls = good.layers.find((l) => l.name === "walls").data.slice();
  const mill = H.stationById(L, "mill");
  for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) if (Math.abs(dx) === 2 || Math.abs(dy) === 2) walls[(mill.ty + dy) * H.MAP_W + mill.tx + dx] = 3;
  const boxed = H.levelFromTiled({ ...good, layers: good.layers.map((l) => (l.name === "walls" ? { ...l, data: walls } : l)) });
  assert.ok(H.checkLevel(boxed).some((e) => e.includes("mill")));
});

test("Ba3ati count follows player count; chores are 3 each, Ba3ati's fake", () => {
  const ids = (n) => Array.from({ length: n }, (_, i) => `u${i}`);
  for (const [n, k] of [[6, 1], [7, 1], [8, 2], [11, 2], [12, 3], [15, 3]]) {
    const roles = R.dealHellaRoles(ids(n));
    assert.equal(Object.values(roles).filter((r) => r === R.BA3ATI).length, k, `${n} players`);
    const chores = R.dealChores(roles, L.stations);
    assert.equal(chores.length, n * R.CHORES_PER_PLAYER);
    assert.equal(R.choreProgress(chores).total, (n - k) * R.CHORES_PER_PLAYER);
    for (const c of chores) assert.equal(c.fake, roles[c.player] === R.BA3ATI);
    // no duplicate station in one player's list
    for (const id of ids(n)) {
      const mine = chores.filter((c) => c.player === id).map((c) => c.station);
      assert.equal(new Set(mine).size, mine.length);
    }
  }
});

test("chore win counts real chores only", () => {
  const chores = [
    { player: "a", station: "mill", done: true, fake: false },
    { player: "b", station: "mill", done: false, fake: true },
  ];
  assert.ok(R.choresComplete(chores));
  assert.ok(!R.choresComplete([{ player: "a", station: "mill", done: false, fake: false }]));
  assert.ok(!R.choresComplete([]));
});

test("kill: grace period, range, cooldown, no team kills", () => {
  const { sim, sockets, p } = walkingMatch([
    { id: "k", role: "1" },
    { id: "k2", role: "1" },
    { id: "v", role: R.HELLA_VILLAGER },
  ]);
  put(p("k"), 1000, 800);
  put(p("v"), 1000 + H.TILE, 800);
  put(p("k2"), 1000, 800 + H.TILE);

  assert.equal(sim.checkKill("k", p("v").idx, T0 + 1000).reason, "cooldown");
  const t = T0 + H.KILL_GRACE_MS;
  assert.equal(sim.checkKill("k", p("k2").idx, t).reason, "bad_target");
  assert.equal(sim.checkKill("v", p("k").idx, t).reason, "not_allowed");

  put(p("v"), 1000 + 2 * H.TILE, 800);
  assert.equal(sim.checkKill("k", p("v").idx, t).reason, "too_far");
  put(p("v"), 1000 + H.TILE, 800);

  const ok = sim.checkKill("k", p("v").idx, t);
  assert.ok(ok.ok);
  sim.applyKill(ok.killer, ok.victim, t);
  assert.equal(p("v").alive, false);
  assert.ok(sockets.v.last("died"));
  assert.equal(sim.checkKill("k", p("v").idx, t + H.KILL_COOLDOWN_MS).reason, "bad_target");
  assert.equal(p("k").killReadyAt, t + H.KILL_COOLDOWN_MS);
});

test("partners are told to Ba3ati only", () => {
  const { sockets, p } = walkingMatch([
    { id: "k", role: "1" },
    { id: "k2", role: "1" },
    { id: "v", role: R.HELLA_VILLAGER },
  ]);
  assert.deepEqual(sockets.k.last("match").partners, [p("k2").idx]);
  assert.equal(sockets.k.last("match").role, "ba3ati");
  assert.deepEqual(sockets.v.last("match").partners, []);
  assert.equal(sockets.v.last("match").killReadyAt, null);
});

test("the living never see ghosts; ghosts see everyone; bodies show to all in view", () => {
  const { sim, sockets, p } = walkingMatch([
    { id: "k", role: "1" },
    { id: "v", role: R.HELLA_VILLAGER },
    { id: "w", role: R.HELLA_VILLAGER },
  ]);
  for (const id of ["k", "v", "w"]) put(p(id), 1000 + p(id).idx * 20, 800);
  const ok = sim.checkKill("k", p("v").idx, T0 + H.KILL_GRACE_MS);
  sim.applyKill(ok.killer, ok.victim, T0 + H.KILL_GRACE_MS);

  sim.tick(T0 + 30000);
  const wSnap = sockets.w.last("snap");
  assert.deepEqual(wSnap.p.map((e) => e[0]), [p("k").idx]);
  assert.deepEqual(wSnap.b.map((e) => e[0]), [p("v").idx]);
  const ghostSnap = sockets.v.last("snap");
  assert.deepEqual(ghostSnap.p.map((e) => e[0]).sort(), [p("k").idx, p("w").idx].sort());
  assert.ok(ghostSnap.p.every((e) => e.length === 3), "living entries have no ghost flag");
});

test("report needs a body in range; the drum needs the ديوان", () => {
  const { sim, p } = walkingMatch([
    { id: "k", role: "1" },
    { id: "v", role: R.HELLA_VILLAGER },
    { id: "w", role: R.HELLA_VILLAGER },
  ]);
  put(p("k"), 300, 300);
  put(p("v"), 310, 300);
  put(p("w"), 300 + 6 * H.TILE, 300);
  const ok = sim.checkKill("k", p("v").idx, T0 + H.KILL_GRACE_MS);
  sim.applyKill(ok.killer, ok.victim);
  assert.equal(sim.bodyNear("w"), null);
  put(p("w"), 310 + H.TILE, 300);
  assert.equal(sim.bodyNear("w").victimId, "v");
  assert.equal(sim.bodyNear("v"), null, "ghosts can't report");

  const drum = H.posOf(L.drum);
  assert.ok(!sim.nearDrum("w"));
  put(p("w"), drum.x + H.TILE, drum.y);
  assert.ok(sim.nearDrum("w"));
  sim.freeze("meeting");
  assert.ok(!sim.nearDrum("w"), "only during the walk");
});

test("a chore needs the full hold at the station; walking away drops it", () => {
  const chores = [{ player: "v", station: "mill", done: false, fake: false }];
  const { sim, sockets, p } = walkingMatch(
    [
      { id: "k", role: "1" },
      { id: "v", role: R.HELLA_VILLAGER },
    ],
    chores,
  );
  const mill = H.posOf(H.stationById(L, "mill"));
  assert.equal(sim.choreStart("v", "mill", T0), "too_far");
  assert.equal(sim.choreStart("v", "souq", T0), "not_allowed", "not assigned");
  put(p("v"), mill.x, mill.y);
  assert.equal(sim.choreStart("v", "mill", T0), null);
  assert.ok(!sim.choreReady("v", "mill", T0 + 1000));
  assert.ok(sim.choreReady("v", "mill", T0 + H.CHORE_HOLD_MS));

  sim.choreStart("v", "mill", T0);
  p("v").lastAt = T0;
  p("v").seq = 0;
  sim.input(sockets.v, { x: mill.x, y: mill.y + 3 * H.TILE, seq: 1 }, T0 + 1000);
  if (p("v").y === mill.y + 3 * H.TILE) {
    assert.ok(!sim.choreReady("v", "mill", T0 + H.CHORE_HOLD_MS), "walked away");
  }
  put(p("v"), mill.x, mill.y);
  sim.choreStart("v", "mill", T0, true);
  assert.ok(!sim.choreReady("v", "mill", T0 + 500), "a mini-game still has a floor");
  assert.ok(sim.choreReady("v", "mill", T0 + H.GAME_HOLD_MS), "a finished mini-game counts at once");

  sim.markChoreDone("v", "mill");
  assert.equal(sim.choreStart("v", "mill", T0), "done");
  sim.resendMatch("v");
  assert.ok(sockets.v.last("match").chores.find((c) => c.station === "mill").done, "client resynced");
});

test("a spectator joins a running match as a ghost with no actions, seen only by ghosts", () => {
  const { sim, sockets, p } = walkingMatch([
    { id: "k", role: "1" },
    { id: "v", role: R.HELLA_VILLAGER },
    { id: "d", role: R.HELLA_VILLAGER, alive: false },
  ]);
  const s = fakeSocket();
  assert.ok(sim.join(s, { userId: "w", name: "w", spectator: true }, T0));
  const w = p("w");
  assert.equal(w.alive, false);
  assert.equal(s.last("match").spectator, true);
  assert.deepEqual(s.last("match").chores, []);

  put(w, p("v").x, p("v").y);
  put(p("k"), p("v").x, p("v").y);
  put(p("d"), p("v").x, p("v").y);
  sim.tick(T0 + 20000);
  const seen = (id) => sockets[id].last("snap").p.map((e) => e[0]);
  assert.ok(!seen("v").includes(w.idx) && !seen("k").includes(w.idx), "the living don't see them");
  assert.ok(seen("d").includes(w.idx), "ghosts do");
  assert.ok(s.last("snap").p.some((e) => e[0] === p("v").idx), "they see the living");

  assert.equal(sim.checkKill("k", w.idx, T0 + 20000).reason, "bad_target");
  assert.ok(!sim.nearDrum("w"));

  // A new match keeps them; leaving removes them.
  sim.setMatch({ phase: "walk", players: [{ userId: "k", name: "k", roleId: "1", alive: true }], chores: [], progress: { done: 0, total: 0 } }, T0);
  assert.ok(p("w"));
  sim.leave(s);
  assert.equal(p("w"), undefined);
});

test("nobody moves outside the walk; non-match users can't join a match", () => {
  const { sim, sockets, p } = walkingMatch([
    { id: "k", role: "1" },
    { id: "v", role: R.HELLA_VILLAGER },
  ]);
  sim.freeze("discussion");
  const before = { x: p("v").x, y: p("v").y };
  assert.equal(sim.input(sockets.v, { x: before.x + 5, y: before.y, seq: 9 }, T0 + 500), false);
  assert.deepEqual({ x: p("v").x, y: p("v").y }, before);
  assert.equal(sim.join(fakeSocket(), { userId: "stranger", name: "x" }), null);

  // A dropped socket keeps the player's spot during a match.
  sim.leave(sockets.v);
  assert.ok(sim.players.has("v"));
  sim.endMatch();
  assert.equal(sim.match, null);
});

test("special roles: جنابو from 6 players, العمدة from 7", () => {
  const count = (n, role) => Object.values(R.dealHellaRoles([...Array(n).keys()].map(String))).filter((r) => r === role).length;
  assert.equal(count(6, R.JENABU), 1);
  assert.equal(count(6, R.OMDA), 0);
  assert.equal(count(7, R.OMDA), 1);
  assert.equal(count(15, R.JENABU), 1);
  assert.equal(count(15, R.BA3ATI), 3);
});

test("العمدة's shield: once per game, next to him; the next kill fails and uses it up", () => {
  const { sim, sockets, p } = walkingMatch([
    { id: "b", role: R.BA3ATI },
    { id: "o", role: R.OMDA },
    { id: "v", role: R.HELLA_VILLAGER },
    { id: "w", role: R.HELLA_VILLAGER },
  ]);
  put(p("o"), 300, 300);
  put(p("v"), 300 + H.TILE * 3, 300);
  assert.equal(sim.checkShield("o", p("v").idx).reason, "too_far");
  put(p("v"), 300 + H.TILE, 300);
  assert.equal(sim.checkShield("o", p("o").idx).reason, "bad_target", "not himself");
  assert.equal(sim.checkShield("w", p("v").idx).reason, "not_allowed", "only العمدة");
  const ok = sim.checkShield("o", p("v").idx);
  assert.ok(ok.ok);
  sim.applyShield(ok.omda, ok.target, T0);
  assert.equal(sockets.o.last("match").role, "omda");
  assert.equal(sockets.o.last("match").shieldUsed, true);
  assert.equal(sim.checkShield("o", p("w").idx).reason, "used");

  const later = T0 + H.KILL_GRACE_MS + 1;
  put(p("b"), 300 + H.TILE * 2, 300);
  const k = sim.checkKill("b", p("v").idx, later);
  assert.ok(k.ok && k.shielded);
  sim.applyShieldBlock(k.killer, k.victim, later);
  assert.ok(p("v").alive);
  assert.equal(sim.checkKill("b", p("v").idx, later + 1).reason, "cooldown");
  const again = sim.checkKill("b", p("v").idx, later + H.KILL_COOLDOWN_MS);
  assert.ok(again.ok && !again.shielded, "the shield is gone");
});

test("جنابو sees the Ba3ati's trail only after a kill, while it lasts", () => {
  const { sim, sockets, p } = walkingMatch([
    { id: "b", role: R.BA3ATI },
    { id: "j", role: R.JENABU },
    { id: "v", role: R.HELLA_VILLAGER },
    { id: "w", role: R.HELLA_VILLAGER },
  ]);
  const b = p("b");
  put(p("j"), b.x, b.y);
  put(p("w"), b.x, b.y);
  let seq = 0;
  let t = T0 + H.KILL_GRACE_MS;
  const walk = (steps) => {
    for (let i = 0; i < steps; i++) {
      t += 100;
      assert.ok(sim.input(sockets.b, { x: b.x + 10, y: b.y, seq: ++seq }, t), "step");
    }
  };
  walk(6);
  sim.tick(t);
  assert.equal(sockets.j.last("snap").f, undefined, "no trail before a kill");

  put(p("v"), b.x + H.TILE, b.y);
  const k = sim.checkKill("b", p("v").idx, t);
  assert.ok(k.ok);
  sim.applyKill(k.killer, k.victim, t);
  assert.equal(sockets.b.last("match").trailUntil, t + H.TRAIL_MS);
  walk(6);
  sim.tick(t);
  const f = sockets.j.last("snap").f;
  assert.equal(f.length, 3, "10 px steps after the kill: a print at 20, 40 and 60 px");
  assert.equal(f[0][3], 0, "facing east");
  assert.equal(sockets.b.last("snap").f.length, 3, "the Ba3ati sees their own trail");
  assert.equal(sockets.w.last("snap").f, undefined, "villagers don't");

  t += H.TRAIL_MS;
  const before = sim.footprints.length;
  walk(6);
  assert.equal(sim.footprints.length, before, "the trail stops after TRAIL_MS");
  sim.tick(t + H.FOOTPRINT_MS + 1);
  assert.equal(sockets.j.last("snap").f, undefined, "faded");
});

test("lamps: a Ba3ati blows one out and waits; anyone living relights; a new walk lights them all", () => {
  const roomEvents = [];
  const { sim, sockets, p } = walkingMatch([{ id: "b", role: "1" }, { id: "v", role: R.HELLA_VILLAGER }, { id: "g", role: R.HELLA_VILLAGER, alive: false }]);
  sim.emitter = { toRoom: (e, d) => roomEvents.push({ e, d }) };
  const at = H.posOf(L.lamps[0]);
  const far = H.posOf(L.lamps[1]);
  for (const id of ["b", "v", "g"]) put(p(id), at.x, at.y + H.TILE);

  assert.equal(sim.useLamp("v", 0, T0).reason, "not_allowed"); // a villager can't put out a lit lamp
  assert.equal(sim.useLamp("b", 1, T0).reason, "too_far");
  assert.equal(sim.useLamp("b", 9, T0).reason, "not_allowed");
  const out = sim.useLamp("b", 0, T0);
  assert.deepEqual([out.ok, out.out, out.readyAt], [true, true, T0 + H.LAMP_COOLDOWN_MS]);
  assert.deepEqual(roomEvents.at(-1), { e: "lamps", d: { out: [0] } });

  assert.equal(sim.useLamp("g", 0, T0 + 1).reason, "not_allowed"); // ghosts can't relight
  const on = sim.useLamp("v", 0, T0 + 1);
  assert.deepEqual([on.ok, on.out, on.readyAt], [true, false, undefined]);
  assert.deepEqual(roomEvents.at(-1).d, { out: [] });

  assert.equal(sim.useLamp("b", 0, T0 + 1000).reason, "cooldown");
  put(p("b"), far.x, far.y + H.TILE);
  assert.equal(sim.useLamp("b", 1, T0 + H.LAMP_COOLDOWN_MS - 1).reason, "cooldown");
  assert.equal(sim.useLamp("b", 1, T0 + H.LAMP_COOLDOWN_MS).ok, true);
  // A late joiner and the Ba3ati's own clock come with the match message.
  sim.sendMatch(p("v"), T0);
  sim.sendMatch(p("b"), T0);
  assert.deepEqual(sockets.v.last("match").lampsOut, [1]);
  assert.equal(sockets.v.last("match").lampReadyAt, null);
  assert.equal(sockets.b.last("match").lampReadyAt, T0 + 2 * H.LAMP_COOLDOWN_MS);

  sim.freeze("meeting");
  assert.equal(sim.useLamp("v", 1, T0).reason, "not_allowed");
  sim.beginWalk(T0 + 400000, T0 + 200000);
  assert.equal(sim.lampsOut.size, 0);
  assert.equal(p("b").lampReadyAt, 0);
});

test("discussion time: 3 min, plus 30 s for each living player above the minimum", () => {
  assert.equal(R.discussionTimeFor(3), 180);
  assert.equal(R.discussionTimeFor(6), 180);
  assert.equal(R.discussionTimeFor(7), 210);
  assert.equal(R.discussionTimeFor(12), 360);
  assert.equal(R.discussionTimeFor(20), 600);
});

// ---- long chores ----

// The placeholder map plus long-chore steps in the open plaza.
function stepMap(extra = []) {
  const map = H.buildPlaceholderMap();
  const places = map.layers.find((l) => l.name === "places");
  let id = 9000;
  const step = (name, order, tx, ty) =>
    places.objects.push({
      id: id++,
      name,
      class: "step",
      type: "step",
      point: true,
      x: H.tileCenter(tx),
      y: H.tileCenter(ty),
      width: 0,
      height: 0,
      rotation: 0,
      visible: true,
      properties: [
        { name: "order", type: "int", value: order },
        { name: "label", type: "string", value: `${name} ${order}` },
      ],
    });
  step("water", 2, 34, 20); // listed out of order on purpose
  step("water", 1, 28, 20);
  step("bread", 1, 28, 27);
  step("grind", 1, 34, 27);
  step("nonsense", 1, 30, 30);
  for (const s of extra) step(...s);
  return map;
}
const SL = H.levelFromTiled(stepMap());

function longMatch(chore) {
  const m = walkingMatch(
    [
      { id: "k", role: "1" },
      { id: "v", role: R.HELLA_VILLAGER },
    ],
    [{ player: "v", step: 0, readyAt: 0, done: false, fake: false, ...chore }],
  );
  m.sim.level = SL;
  return m;
}

const stepPos = (id, i) => H.posOf(H.longSteps(SL, id)[i]);

test("long chores: steps come from the map in order; unknown ids are ignored; steps are checked", () => {
  assert.deepEqual(H.checkLevel(SL), []);
  assert.deepEqual(SL.longChores.map((c) => c.id).sort(), ["bread", "grind", "water"]);
  const water = H.longChoreById(SL, "water");
  assert.equal(water.kind, "carry");
  assert.deepEqual(water.steps.map((s) => [s.tx, s.ty, s.label]), [[28, 20, "water 1"], [34, 20, "water 2"]]);
  assert.equal(H.longSteps(SL, "bread").length, 2, "timed: start and finish at one place");
  assert.equal(H.longSteps(SL, "grind").length, 1);
  assert.deepEqual(L.longChores, [], "the placeholder has none");
  const walled = H.levelFromTiled(stepMap([["lamps", 1, 0, 0]]));
  assert.ok(H.checkLevel(walled).some((e) => e.includes("lamps step 1")));
  const twoBreads = H.levelFromTiled(stepMap([["bread", 2, 30, 27]]));
  assert.ok(H.checkLevel(twoBreads).some((e) => e.includes("bread needs exactly one step")));
});

test("deal: 3 short + 1 long each, fake for Ba3ati; no long chore with a step at one of your stations", () => {
  const ids = ["a", "b", "c", "d", "e", "f", "g", "h"];
  const roles = R.dealHellaRoles(ids);
  const chores = R.dealChores(roles, SL.stations, Math.random, SL.longChores);
  for (const id of ids) {
    const mine = chores.filter((c) => c.player === id);
    assert.equal(mine.filter((c) => c.station).length, R.CHORES_PER_PLAYER);
    const longs = mine.filter((c) => c.long);
    assert.equal(longs.length, 1);
    assert.equal(longs[0].step, 0);
    assert.equal(longs[0].fake, roles[id] === R.BA3ATI);
  }
  const k = R.ba3atiCountFor(ids.length);
  assert.equal(R.choreProgress(chores).total, (ids.length - k) * (R.CHORES_PER_PLAYER + 1));

  const mill = H.stationById(L, "mill");
  const atMill = [{ id: "grind", kind: "hold", holdMs: 20000, steps: [{ tx: mill.tx + 1, ty: mill.ty }] }];
  const three = (pick) => L.stations.filter((s) => pick.includes(s.id));
  const withMill = R.dealChores({ a: R.HELLA_VILLAGER }, three(["mill", "souq", "dunki"]), Math.random, atMill);
  assert.ok(!withMill.some((c) => c.long), "grind next to my mill chore");
  const noMill = R.dealChores({ a: R.HELLA_VILLAGER }, three(["zariba", "souq", "dunki"]), Math.random, atMill);
  assert.ok(noMill.some((c) => c.long === "grind"));
});

test("deal: an app without the long-chore client gets short chores only", () => {
  const ids = ["a", "b", "c", "d", "e", "f"];
  const roles = R.dealHellaRoles(ids);
  const chores = R.dealChores(roles, SL.stations, Math.random, SL.longChores, (p) => p !== "b");
  assert.equal(chores.filter((c) => c.player === "b" && c.long).length, 0);
  assert.equal(chores.filter((c) => c.player === "b" && c.station).length, R.CHORES_PER_PLAYER);
  for (const id of ids.filter((x) => x !== "b")) assert.equal(chores.filter((c) => c.player === id && c.long).length, 1);
});

test("a chain chore goes step by step, in order, and stays out of the old chores list", () => {
  const { sim, sockets, p } = longMatch({ long: "water" });
  assert.equal(sim.longStart("v", "water", T0).reason, "too_far");
  assert.equal(sim.longStart("v", "bread", T0).reason, "not_allowed", "not assigned");
  const second = stepPos("water", 1);
  put(p("v"), second.x, second.y);
  assert.equal(sim.longStart("v", "water", T0).reason, "too_far", "step 2 before step 1");

  const first = stepPos("water", 0);
  put(p("v"), first.x, first.y);
  assert.deepEqual(sim.longStart("v", "water", T0), { ok: true, holdMs: H.STEP_HOLD_MS, step: 0 });
  assert.ok(!sim.longReady("v", "water", T0 + 1000));
  assert.ok(sim.longReady("v", "water", T0 + H.STEP_HOLD_MS));
  const next = R.advanceLong(SL, "water", 0, T0);
  assert.deepEqual(next, { step: 1, readyAt: null, done: false });
  sim.markLongStep("v", "water", next);
  assert.equal(sim.longStep("v", "water"), 1);

  put(p("v"), second.x, second.y);
  assert.equal(sim.longStart("v", "water", T0).ok, true);
  const last = R.advanceLong(SL, "water", 1, T0);
  assert.equal(last.done, true);
  sim.markLongStep("v", "water", last);
  assert.equal(sim.longStart("v", "water", T0).reason, "done");

  sim.resendMatch("v");
  const m = sockets.v.last("match");
  assert.deepEqual(m.long, [{ id: "water", step: 2, readyAt: 0, done: true, heldMs: 0 }]);
  assert.ok(m.chores.every((c) => c.station), "older apps read every chore as a station");
});

test("bread: put the dough in, come back after the wait, finish at the same place", () => {
  const { sim, p } = longMatch({ long: "bread" });
  const oven = stepPos("bread", 0);
  put(p("v"), oven.x, oven.y);
  assert.equal(sim.longStart("v", "bread", T0).ok, true);
  const next = R.advanceLong(SL, "bread", 0, T0);
  assert.deepEqual(next, { step: 1, readyAt: T0 + H.LONG_CHORES.bread.waitMs, done: false });
  sim.markLongStep("v", "bread", next);
  assert.deepEqual(sim.longStart("v", "bread", T0 + 10000), { ok: false, reason: "wait", readyAt: next.readyAt });
  assert.equal(sim.longStart("v", "bread", next.readyAt).ok, true);
  assert.equal(R.advanceLong(SL, "bread", 1, next.readyAt).done, true);
});

test("grind: walking off pauses the hold and keeps the time held", () => {
  const { sim, sockets, p } = longMatch({ long: "grind" });
  const mill = stepPos("grind", 0);
  const need = H.LONG_CHORES.grind.holdMs;
  put(p("v"), mill.x, mill.y);
  assert.equal(sim.longStart("v", "grind", T0).holdMs, need);
  assert.ok(!sim.longReady("v", "grind", T0 + 8000));

  p("v").lastAt = T0 + 7000;
  p("v").seq = 0;
  assert.ok(sim.input(sockets.v, { x: mill.x, y: mill.y - 2 * H.TILE, seq: 1 }, T0 + 8000), "moved");
  assert.equal(p("v").chore, null);
  assert.equal(p("v").held.grind, 8000);
  sim.resendMatch("v");
  assert.equal(sockets.v.last("match").long[0].heldMs, 8000);

  put(p("v"), mill.x, mill.y);
  assert.equal(sim.longStart("v", "grind", T0 + 9000).holdMs, need - 8000);
  assert.ok(!sim.longReady("v", "grind", T0 + 9000 + need - 9000));
  assert.ok(sim.longReady("v", "grind", T0 + 9000 + need - 8000));
  sim.markLongStep("v", "grind", R.advanceLong(SL, "grind", 0, T0));
  assert.equal(p("v").held.grind, undefined);
});
