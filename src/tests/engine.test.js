const test = require("node:test");
const assert = require("node:assert/strict");
const R = require("../api/game/engine/rules");

// Builds a state from "id:roleId" specs; a trailing "!" marks a dead player.
const mk = (...specs) =>
  R.createState(
    specs.map((s) => {
      const dead = s.endsWith("!");
      const [id, roleId] = s.replace("!", "").split(":");
      return { id, name: id.toUpperCase(), roleId, alive: !dead };
    }),
  );
const alive = (st, id) => st.players.find((p) => p.id === id).alive;
const role = (st, id) => st.players.find((p) => p.id === id).roleId;
const act = (type, player, target, target2) => ({ type, player, target, target2 });

test("al3omda protecting the ba3ati target saves them", () => {
  const s = mk("b:1", "o:2", "v:4", "x:4");
  const { state, outcome } = R.resolveNight(s, [
    act("ba3atiKill", "b", "v"),
    act("al3omdaProtect", "o", "v"),
  ]);
  assert.equal(alive(state, "v"), true);
  assert.deepEqual(outcome.newlyDead, []);
});

test("two ba3ati with different targets kill both", () => {
  const s = mk("b1:1", "b2:1", "o:2", "v1:4", "v2:3");
  const { state, outcome } = R.resolveNight(s, [
    act("ba3atiKill", "b1", "v1"),
    act("ba3atiKill", "b2", "v2"),
  ]);
  assert.equal(alive(state, "v1"), false);
  assert.equal(alive(state, "v2"), false);
  assert.deepEqual(outcome.newlyDead.sort(), ["v1", "v2"]);
});

test("damazeen protection blocks ba3ati, kabeer kill and conversion only", () => {
  const s = mk("b:1", "k:7", "d:3", "d2:3", "v1:4", "v2:4", "v3:4", "bl:6", "aj:5", "w:9", "v4:2", "v5:8");
  const { state, outcome } = R.resolveNight(s, [
    act("damazeenProtect", "d"),
    act("ba3atiKill", "b", "v1"),
    act("kabeerConvert", "k", "v2"),
    act("damazeenKill", "d2", "v3"),
    act("ballahKill", "bl", "v4"),
    act("abuJanzeerKill", "aj", "v5"),
    act("wadAlzalatSplash", "w", "b"),
  ]);
  assert.equal(alive(state, "v1"), true);
  assert.equal(role(state, "v2"), "4");
  assert.equal(alive(state, "v3"), false);
  assert.equal(alive(state, "v4"), false);
  assert.equal(alive(state, "v5"), false);
  assert.equal(alive(state, "b"), false);
  assert.deepEqual(outcome.converted, []);
});

test("kabeer kill is blocked like a ba3ati kill", () => {
  const s = mk("k:7", "o:2", "v:4", "x:3");
  const blocked = R.resolveNight(s, [act("kabeerKill", "k", "v"), act("al3omdaProtect", "o", "v")]);
  assert.equal(alive(blocked.state, "v"), true);
  const hit = R.resolveNight(s, [act("kabeerKill", "k", "v")]);
  assert.equal(alive(hit.state, "v"), false);
  assert.deepEqual(hit.outcome.newlyDead, ["v"]);
});

test("conversion beats a ba3ati kill on the same target", () => {
  const s = mk("b:1", "k:7", "v:4", "x:2", "y:3");
  const { state, outcome } = R.resolveNight(s, [
    act("ba3atiKill", "b", "v"),
    act("kabeerConvert", "k", "v"),
  ]);
  assert.equal(alive(state, "v"), true);
  assert.equal(role(state, "v"), "1");
  assert.deepEqual(outcome.converted, [{ targetId: "v", targetName: "V" }]);
  assert.deepEqual(outcome.newlyDead, []);
});

test("conversion blocked by al3omda leaves the target a living villager", () => {
  const s = mk("b:1", "k:7", "o:2", "v:4", "y:3");
  const { state, outcome } = R.resolveNight(s, [
    act("ba3atiKill", "b", "v"),
    act("kabeerConvert", "k", "v"),
    act("al3omdaProtect", "o", "v"),
  ]);
  assert.equal(alive(state, "v"), true);
  assert.equal(role(state, "v"), "4");
  assert.deepEqual(outcome.converted, []);
});

test("conversion of a player killed by damazeen does not happen", () => {
  const s = mk("k:7", "d:3", "v:4", "x:2", "y:2");
  const { state, outcome } = R.resolveNight(s, [
    act("kabeerConvert", "k", "v"),
    act("damazeenKill", "d", "v"),
  ]);
  assert.equal(alive(state, "v"), false);
  assert.equal(role(state, "v"), "4");
  assert.deepEqual(outcome.converted, []);
});

test("ballah and abu janzeer on the same target are both reported", () => {
  const s = mk("bl:6", "aj:5", "v:4", "b:1", "o:2");
  const { state, outcome } = R.resolveNight(s, [
    act("ballahKill", "bl", "v"),
    act("abuJanzeerKill", "aj", "v"),
  ]);
  assert.equal(alive(state, "v"), false);
  assert.deepEqual(outcome.ballahKills, [
    { victimId: "v", victimName: "V", killerId: "bl", killerName: "BL" },
  ]);
  assert.deepEqual(outcome.abuJanzeerDead, ["v"]);
  assert.deepEqual(outcome.newlyDead, []);
});

test("abu janzeer is credited even when the ba3ati also killed the target", () => {
  const s = mk("aj:5", "b:1", "v:4", "o:2", "x:3");
  const { outcome } = R.resolveNight(s, [
    act("ba3atiKill", "b", "v"),
    act("abuJanzeerKill", "aj", "v"),
  ]);
  assert.deepEqual(outcome.abuJanzeerDead, ["v"]);
  assert.deepEqual(outcome.newlyDead, ["v"]);
});

test("abu janzeer on an already dead target does nothing", () => {
  const s = mk("aj:5", "v:4!", "o:2", "b:1", "x:3");
  const { outcome } = R.resolveNight(s, [act("abuJanzeerKill", "aj", "v")]);
  assert.deepEqual(outcome.abuJanzeerDead, []);
});

test("wad alzalat kills a ba3ati, or dies splashing anyone else", () => {
  const s = mk("w:9", "b:1", "v:4", "o:2", "x:3");
  const hit = R.resolveNight(s, [act("wadAlzalatSplash", "w", "b")]);
  assert.equal(alive(hit.state, "b"), false);
  assert.equal(alive(hit.state, "w"), true);
  assert.deepEqual(hit.outcome.wadAlzalatResults, [
    { wadPlayerId: "w", wadPlayerName: "W", success: true },
  ]);
  const miss = R.resolveNight(s, [act("wadAlzalatSplash", "w", "v")]);
  assert.equal(alive(miss.state, "v"), true);
  assert.equal(alive(miss.state, "w"), false);
  assert.equal(miss.outcome.wadAlzalatResults[0].success, false);
});

test("wad alzalat reads the pre-conversion role", () => {
  const s = mk("w:9", "k:7", "v:4", "o:2", "x:3");
  const { state, outcome } = R.resolveNight(s, [
    act("kabeerConvert", "k", "v"),
    act("wadAlzalatSplash", "w", "v"),
  ]);
  assert.equal(alive(state, "w"), false);
  assert.equal(role(state, "v"), "1");
  assert.equal(outcome.wadAlzalatResults[0].success, false);
});

test("damazeen kill is in newlyDead, a ballah kill is not", () => {
  const s = mk("d:3", "bl:6", "v1:4", "v2:4", "b:1");
  const { outcome } = R.resolveNight(s, [
    act("damazeenKill", "d", "v1"),
    act("ballahKill", "bl", "v2"),
  ]);
  assert.deepEqual(outcome.newlyDead, ["v1"]);
});

test("al3omda cannot protect the same player two nights in a row", () => {
  const s = mk("o:2", "v:4", "b:1", "x:3", "y:3");
  const n1 = R.resolveNight(s, [act("al3omdaProtect", "o", "v")]).state;
  assert.deepEqual(n1.lastAl3omdaTargets, { o: "v" });
  const res = R.validateAction(n1, act("al3omdaProtect", "o", "v"));
  assert.deepEqual(res, { ok: false, error: R.ERRORS.al3omdaRepeat });
  assert.equal(R.canTarget(n1, "o", "al3omdaProtect", "v"), false);
  // After a night without protecting, the restriction clears.
  const n2 = R.resolveNight(n1, [act("skip", "o")]).state;
  assert.equal(R.validateAction(n2, act("al3omdaProtect", "o", "v")).ok, true);
});

test("once-per-game actions are rejected the second time", () => {
  let s = mk("d:3", "bl:6", "k:7", "w:9", "v:4", "x:4", "o:2");
  const cases = [
    [act("damazeenKill", "d", "v"), R.ERRORS.damazeenAttackUsed],
    [act("damazeenProtect", "d"), R.ERRORS.damazeenProtectUsed],
    [act("ballahKill", "bl", "v"), R.ERRORS.ballahUsed],
    [act("kabeerConvert", "k", "v"), R.ERRORS.kabeerConvertUsed],
    [act("wadAlzalatSplash", "w", "v"), R.ERRORS.wadAlzalatUsed],
  ];
  for (const [a, err] of cases) {
    assert.equal(R.validateAction(s, a).ok, true);
    s = R.recordUsage(s, a);
    assert.deepEqual(R.validateAction(s, a), { ok: false, error: err });
  }
});

test("kabeer cannot convert a ba3ati-team player", () => {
  const s = mk("k:7", "b:1", "v:4", "o:2", "x:3");
  assert.deepEqual(R.validateAction(s, act("kabeerConvert", "k", "b")), {
    ok: false,
    error: R.ERRORS.kabeerConvertTeam,
  });
});

test("targets must be alive; jenabu needs two different targets", () => {
  const s = mk("j:8", "v:4", "x:2!", "b:1", "y:3");
  assert.deepEqual(R.validateAction(s, act("ba3atiKill", "b", "x")), { ok: false, error: null });
  assert.deepEqual(R.validateAction(s, act("jenabuCompare", "j", "v", "v")), { ok: false, error: null });
  assert.deepEqual(R.validateAction(s, act("jenabuCompare", "j", "v", "x")), { ok: false, error: null });
  assert.equal(R.validateAction(s, act("jenabuCompare", "j", "v", "b")).ok, true);
});

test("checkActor rejects dead actors and the wrong role", () => {
  const s = mk("b:1", "o:2!", "v:4", "x:3", "y:3");
  assert.equal(R.validateAction(s, act("al3omdaProtect", "o", "v"), { checkActor: true }).ok, false);
  assert.equal(R.validateAction(s, act("al3omdaProtect", "b", "v"), { checkActor: true }).ok, false);
  assert.equal(R.validateAction(s, act("ba3atiKill", "b", "v"), { checkActor: true }).ok, true);
});

test("kashif and jenabu reveals", () => {
  const s = mk("b:1", "k:7", "aj:5", "v:4", "o:2");
  assert.equal(R.kashifReveal(s, "k"), "7");
  assert.equal(R.jenabuCompare(s, "b", "k"), true);
  assert.equal(R.jenabuCompare(s, "b", "v"), false);
  assert.equal(R.jenabuCompare(s, "aj", "v"), false);
  assert.equal(R.jenabuCompare(s, "o", "v"), true);
});

test("canTarget: no self, ba3ati team cannot target each other, al3omda may self-protect", () => {
  const s = mk("b:1", "k:7", "o:2", "v:4", "d:4!");
  assert.equal(R.canTarget(s, "b", "ba3atiKill", "b"), false);
  assert.equal(R.canTarget(s, "b", "ba3atiKill", "k"), false);
  assert.equal(R.canTarget(s, "k", "kabeerConvert", "b"), false);
  assert.equal(R.canTarget(s, "b", "ba3atiKill", "v"), true);
  assert.equal(R.canTarget(s, "b", "ba3atiKill", "d"), false);
  assert.equal(R.canTarget(s, "o", "al3omdaProtect", "o"), true);
  assert.equal(R.canTarget(s, "v", "kashifReveal", "v"), false);
});

test("availableActions marks used abilities disabled and always offers skip", () => {
  let s = mk("d:3", "v:4", "b:1", "o:2", "x:2");
  s = R.recordUsage(s, act("damazeenKill", "d", "v"));
  assert.deepEqual(R.availableActions(s, "d").modes, [
    { type: "damazeenKill", enabled: false },
    { type: "damazeenProtect", enabled: true },
    { type: "skip", enabled: true },
  ]);
});

test("vote: single top target out, tie or no votes means nobody", () => {
  const s = mk("a:1", "b:2", "c:4", "d:3!", "e:3");
  const one = R.resolveVote(s, ["a", "a", "b"]);
  assert.equal(one.eliminated, "a");
  assert.equal(alive(one.state, "a"), false);
  assert.equal(R.resolveVote(s, ["a", "b"]).eliminated, null);
  assert.equal(R.resolveVote(s, []).eliminated, null);
  // Votes for dead players are ignored.
  assert.equal(R.resolveVote(s, ["d", "d", "d", "c"]).eliminated, "c");
});

test("decideWinner", () => {
  const p = (...roles) => roles.map((roleId) => ({ roleId }));
  assert.equal(R.decideWinner(p("1", "1", "2")), "1");
  assert.equal(R.decideWinner(p("7", "4")), null);
  assert.equal(R.decideWinner(p("1", "10"), { parity: true }), "1");
  assert.equal(R.decideWinner(p("1", "10", "10"), { parity: true }), null);
  assert.equal(R.decideWinner(p("10"), { parity: true }), "2");
  assert.equal(R.decideWinner(p("2", "4")), "2");
  assert.equal(R.decideWinner(p("5")), "3");
  assert.equal(R.decideWinner(p()), "0");
  assert.equal(R.decideWinner(p("1", "5", "2")), null);
  assert.equal(R.decideWinner(p("5", "2")), null);
  assert.equal(R.decideWinner(p("1", "7", "5")), "1");
});

test("validateDistribution", () => {
  assert.equal(R.validateDistribution({ 1: 1, 2: 4 }, 5).ok, true);
  assert.equal(R.validateDistribution({ 1: -1, 2: 6 }, 5).ok, false);
  assert.equal(R.validateDistribution({ 1: 1.5, 2: 4 }, 5).ok, false);
  assert.equal(R.validateDistribution({ 1: 1, 2: 3 }, 5).ok, false);
  assert.equal(R.validateDistribution({ 1: 1, 2: 10 }, 5).ok, false);
  assert.equal(R.validateDistribution({ 1: 1, 2: 9 }, 5).ok, true);
});

test("validateDistribution refuses one-sided teams", () => {
  const err = (d, n) => R.validateDistribution(d, n).error;
  assert.equal(err({ 1: 0, 2: 5 }, 5), R.ERRORS.noBa3ati);
  assert.equal(err({ 2: 2, 5: 1, 3: 2 }, 5), R.ERRORS.noBa3ati);
  assert.equal(err({ 1: 4, 7: 1 }, 5), R.ERRORS.tooManyBa3ati);
  assert.equal(err({ 1: 3, 2: 2 }, 5), R.ERRORS.tooManyBa3ati);
  assert.equal(err({ 1: 2, 7: 1, 2: 3 }, 6), R.ERRORS.tooManyBa3ati);
  assert.equal(err({ 1: 2, 2: 3 }, 5), undefined);
  assert.equal(err({ 7: 1, 2: 4 }, 5), undefined);
  // The Kabeer is past the player count here, so nobody would be dealt it.
  assert.equal(err({ 2: 5, 7: 1 }, 5), R.ERRORS.noBa3ati);
  assert.equal(err({ 1: 1, 2: 3, 99: 1 }, 5), R.ERRORS.invalidDistribution);
});

test("assignRoles deals every player a role from the pool", () => {
  let seed = 1;
  const rng = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  const ids = ["a", "b", "c", "d", "e"];
  const out = R.assignRoles(ids, { 1: 1, 2: 1, 3: 1, 4: 2 }, rng);
  assert.deepEqual(Object.keys(out).sort(), ids);
  const dealt = Object.values(out).sort();
  assert.deepEqual(dealt, ["1", "2", "3", "4", "4"]);
});
