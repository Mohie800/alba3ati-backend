const test = require("node:test");
const assert = require("node:assert/strict");
const F = require("../api/services/farming.service");

let clock = 0;
// roles: one id per player; names are the user ids
function game(roomId, names, roles, extra = {}) {
  const result = extra.result || "2";
  return {
    roomId,
    mode: "classic",
    isQuickPlay: false,
    result,
    rounds: 1,
    endedAt: new Date(++clock * 1000),
    actions: [],
    ...extra,
    players: names.map((user, i) => ({
      user,
      dealtRoleId: roles[i],
      roleId: roles[i],
      outcome: (result === "1") === ["1", "7"].includes(roles[i]) ? "win" : "loss",
      leftMidGame: false,
    })),
  };
}
const five = ["a", "b", "c", "d", "e"];
const sacrifice = ["1", "3", "3", "3", "2"];
const normal = ["1", "2", "3", "4", "2"];

test("a sacrifice is flagged alone, a single normal quick win is not", () => {
  assert.equal(F.classify(game("r", five, sacrifice)), "sacrifice");
  assert.equal(F.classify(game("r", five, ["2", "2", "2", "2", "2"])), "oneSided");
  assert.equal(F.classify(game("r", five, normal)), "quick");
  assert.equal(F.findGroups([game("r", five, normal)]).length, 0);
  assert.equal(F.findGroups([game("r", five, sacrifice)]).length, 1);
});

test("longer games, Ba3ati wins, quick play and hella are left alone", () => {
  for (const extra of [{ rounds: 2 }, { result: "1" }, { isQuickPlay: true }, { mode: "hella" }])
    assert.equal(F.classify(game("r", five, sacrifice, extra)), null);
});

test("quick wins count once the same group has three, even across rooms", () => {
  const two = [game("r1", five, normal), game("r1", five, normal)];
  assert.equal(F.findGroups(two).length, 0);
  const groups = F.findGroups([...two, game("r2", ["a", "b", "c", "x", "y"], normal)]);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].length, 3);
  const strangers = game("r3", ["v", "w", "x", "y", "z"], normal);
  assert.equal(F.findGroups([...two, strangers]).length, 0);
});

test("quick wins spread over many normal games are not farming", () => {
  const long = () => game("r1", five, normal, { rounds: 3 });
  const quick = () => game("r1", five, normal);
  assert.equal(F.findGroups([quick(), long(), long(), quick(), long(), long(), quick()]).length, 0);
  const mixed = F.findGroups([quick(), long(), quick(), long(), quick(), long(), long(), quick()]);
  assert.equal(mixed[0].length, 3);
});

test("a game linking two groups merges them", () => {
  const g = F.findGroups([
    game("r1", ["a", "b", "c", "d"], ["1", "3", "3", "2"]),
    game("r2", ["w", "x", "y", "z"], ["1", "3", "3", "2"]),
    game("r3", ["a", "b", "w", "x"], ["1", "3", "3", "2"]),
  ]);
  assert.equal(g.length, 1);
  assert.equal(g[0].length, 3);
});

test("farmed wins skip losers and leavers, ranks are recomputed", () => {
  const g1 = game("r", five, sacrifice);
  g1.players[4].leftMidGame = true;
  const totals = F.countFlagged(F.findGroups([g1, game("r", five, sacrifice)]));
  assert.deepEqual([...totals].map(([id, t]) => [id, t.wins, t.games]), [
    ["a", 0, 2], ["b", 2, 2], ["c", 2, 2], ["d", 2, 2], ["e", 1, 2],
  ]);
  const scores = [
    { user: "b", wins: 5, games: 9 },
    { user: "z", wins: 4, games: 9 },
    { user: "y", wins: 3, games: 8 },
    { user: "c", wins: 2, games: 5 },
  ];
  const players = F.comparePlayers(scores, totals);
  assert.ok(!players.some((p) => p.id === "a"), "the losing Ba3ati isn't listed");
  const b = players.find((p) => p.id === "b");
  assert.deepEqual([b.rank, b.rankAfter, b.wins, b.winsAfter], [1, 2, 5, 3]);
  const c = players.find((p) => p.id === "c");
  assert.deepEqual([c.rank, c.rankAfter], [4, null]);
});

test("counts Damazeen who went for the Ba3ati on night 1", () => {
  const kill = (player, target, round = 1) => ({ round, type: "damazeenKill", player, target });
  const g = game("r", five, sacrifice, {
    actions: [kill("b", "a"), kill("c", "a"), kill("d", "e"), kill("b", "a", 2)],
  });
  assert.deepEqual(F.firstNightHits(g), { hits: 2, attacks: 3 });
});
