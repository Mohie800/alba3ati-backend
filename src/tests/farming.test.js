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

const seven = ["a", "b", "c", "d", "e", "f", "g"];
const H7 = ["1", "10", "10", "10", "10", "10", "8"];
const hella = (roomId, x = {}) => game(roomId, seven, H7, { mode: "hella", rounds: 2, endedBy: "vote", ...x });
const long = (roomId) => hella(roomId, { rounds: 4 });

test("الحلة: a first-night win is one before the second walk", () => {
  assert.ok(F.firstNightWin(hella("r")));
  assert.ok(F.firstNightWin(hella("r", { rounds: 1, endedBy: "chores" })));
  assert.ok(F.firstNightWin(hella("r", { endedBy: null })), "records from before endedBy");
  assert.ok(!F.firstNightWin(hella("r", { endedBy: "chores" })));
  assert.ok(!F.firstNightWin(hella("r", { endedBy: null, actions: [{ round: 2, type: "hellaKill" }] })));
  assert.ok(!F.firstNightWin(hella("r", { result: "1" })));
  assert.ok(!F.firstNightWin(long("r")));
});

test("الحلة: seven first-night wins within ten games in one room", () => {
  const n = (k, room = "r") => Array.from({ length: k }, () => hella(room));
  assert.equal(F.findHellaRooms(n(6)).length, 0);
  assert.equal(F.findHellaRooms(n(7))[0].items.length, 7);
  assert.equal(F.findHellaRooms([...n(4, "r1"), ...n(4, "r2")]).length, 0, "rooms aren't mixed");
  const three = () => [long("r"), long("r"), long("r")];
  const [room] = F.findHellaRooms([...n(4), ...three(), ...n(3)]);
  assert.deepEqual([room.items.length, room.played.length, room.firstNight], [7, 10, 7]);
  assert.equal(F.findHellaRooms([...n(4), ...three(), long("r"), ...n(3)]).length, 0);
});

test("a shared phone is flagged in any mode, and only against its own accounts", () => {
  const share = (g) => ((g.players[0].phone = g.players[1].phone = 1), g);
  for (const g of [share(game("r", five, normal, { rounds: 3 })), share(game("r", five, normal, { isQuickPlay: true }))])
    assert.equal(F.findGroups([g])[0][0].reason, "samePhone");
  const [room] = F.findHellaRooms([share(long("r"))]);
  assert.equal(room.items[0].reason, "samePhone");
  assert.deepEqual([...F.countFlagged([room.items]).keys()], ["a", "b"]);
});

test("first vote and Ba3ati record", () => {
  const vote = (player, target, round = 1) => ({ round, type: "vote", player, target });
  const g = hella("r", { actions: [vote("a", "a"), vote("b", "a"), vote("c", "b"), vote("d", "a", 2)] });
  assert.deepEqual(F.firstVote(g), { votes: 3, hits: 2, self: 1 });
  assert.deepEqual(F.ba3atiRecord([g, hella("r", { result: "1" })]), [{ id: "a", games: 2, wins: 1 }]);
});

test("players are matched by the phone they sat down from", () => {
  const { rememberPhone, sharedPhones } = require("../api/game/seatPhones");
  const on = (deviceId) => ({ handshake: { auth: { deviceId } } });
  rememberPhone("a", on("X1"));
  rememberPhone("b", on(" x1 "));
  rememberPhone("c", on("Y"));
  rememberPhone("d", on(""));
  rememberPhone("e", on(undefined));
  assert.deepEqual([...sharedPhones(["a", "b", "c", "d", "e"])], [["a", 1], ["b", 1]]);
  assert.equal(sharedPhones(["a", "c", "d", "e"]).size, 0);
  rememberPhone("b", on("Z"));
  assert.equal(sharedPhones(["a", "b"]).size, 0, "moved to another phone");
});
