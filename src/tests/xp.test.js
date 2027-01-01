// The saving part needs a Mongo it may wipe:
//   TEST_MONGO_URI=mongodb://127.0.0.1:27017/xp-test node --test src/tests/xp.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const { XP, xpForLevel, levelFor, levelCoins, scoreGame } = require("../api/game/hella/xp.game");

test("levels: each costs 60 more than the last", () => {
  assert.deepEqual([1, 2, 3, 4, 100].map(xpForLevel), [0, 60, 180, 360, 297000]);
  for (let l = 1; l <= 500; l++) {
    assert.equal(levelFor(xpForLevel(l)), l);
    if (l > 1) assert.equal(levelFor(xpForLevel(l) - 1), l - 1);
  }
  assert.equal(levelFor(undefined), 1);
  assert.equal(levelCoins(4, 4), 0);
  assert.equal(levelCoins(4, 6), 10);
  assert.equal(levelCoins(9, 10), 30);
});

const P = (id, roleId, over = {}) => ({ id, roleId, status: "alive", kills: 0, left: false, leftDead: false, outcome: "win", ...over });
const game = (over = {}) =>
  scoreGame({
    players: [
      P("v1", "10"),
      P("v2", "2", { status: "dead" }),
      P("gone", "10", { status: "dead", leftDead: true }),
      P("quit", "10", { status: "dead", left: true }),
      P("k", "1", { kills: 3, outcome: "loss", status: "dead" }),
    ],
    chores: [
      { player: "v1", done: true },
      { player: "v1", done: false },
      { player: "gone", done: true },
      { player: "gone", done: true },
      { player: "quit", done: true },
      { player: "k", done: true, fake: true },
    ],
    votes: [
      { round: 1, player: "v1", target: "v2" },
      { round: 1, player: "v2", target: "v1" },
      { round: 1, player: "v2", target: "k" }, // changed their vote
      { round: 2, player: "v2", target: "k" },
      { round: 2, player: "k", target: "k" },
    ],
    seconds: 400,
    ...over,
  });

test("a game's XP: win, chores, votes, kills, and leaving", () => {
  const s = game();
  const of = Object.fromEntries(s.players.map((p) => [p.player, p]));
  assert.equal(of.v1.total, 20 + 40 + 5);
  assert.equal(of.v2.total, 20 + 40 + 20);
  assert.deepEqual([of.gone.total, of.gone.leftCut], [53, 17]); // 70 less a quarter
  assert.equal(of.quit.total, 0);
  assert.deepEqual([of.k.total, of.k.chores, of.k.votes], [50, 0, 0]);
  assert.equal(s.star, "k");
});

test("the star: ties go to the winners, never to someone who left or did nothing", () => {
  const two = { kills: 2, outcome: "loss" };
  const players = [P("k", "1", two), P("v", "10"), P("gone", "10", { leftDead: true })];
  const votes = [1, 2].map((round) => ({ round, player: "v", target: "k" }));
  const more = [1, 2, 3].map((round) => ({ round, player: "gone", target: "k" }));
  assert.equal(scoreGame({ players, votes: [...votes, ...more] }).star, "v");
  assert.equal(scoreGame({ players: [P("a", "10"), P("b", "10")] }).star, null);
});

test("games under two minutes give nothing", () => {
  const s = game({ seconds: XP.minSeconds - 1 });
  assert.ok(s.short && s.star === null && s.players.every((p) => p.total === 0));
});

const uri = process.env.TEST_MONGO_URI;
test("saving", { skip: !uri && "TEST_MONGO_URI is not set" }, async (t) => {
  await mongoose.connect(uri);
  await mongoose.connection.dropDatabase();
  const User = require("../api/models/user.model");
  const CoinTransaction = require("../api/models/coinTransaction.model");
  const GameRecord = require("../api/models/gameRecord.model");
  const Room = require("../api/models/room.model");
  const { awardOne } = require("../api/services/xp.service");
  t.after(async () => {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
  const at = new Date("2027-01-05T10:00:00Z");
  // Straight to the collection: accounts from before levels have none of the fields.
  const old = async (over = {}) => (await User.collection.insertOne({ name: "p", coins: 7, ...over })).insertedId;

  await t.test("an old account gets XP, one first-win bonus a day, and level coins", async () => {
    const id = await old();
    const a = await awardOne(id, { total: 80, won: true }, at, {});
    assert.deepEqual([a.gained, a.firstWin, a.from.level, a.to], [130, 50, 1, { level: 2, into: 70, need: 120 }]);
    assert.deepEqual([a.levelCoins, a.balance], [5, 12]);
    const b = await awardOne(id, { total: 80, won: true }, at, {});
    assert.deepEqual([b.gained, b.firstWin], [80, 0]);
    // 22:30 UTC is already tomorrow in Khartoum.
    const c = await awardOne(id, { total: 20, won: true }, new Date("2027-01-05T22:30:00Z"), {});
    assert.equal(c.firstWin, 50);
    const u = await User.findById(id).lean();
    assert.deepEqual([u.xp, u.level], [280, 3]);
    assert.equal(await CoinTransaction.countDocuments({ user: id, type: "level_up" }), 2);
  });

  await t.test("the daily cap, and nothing at all for a zero game", async () => {
    const id = await old({ xp: 500, level: 4, xpDay: { day: "2027-01-05", earned: 3990, won: true } });
    const a = await awardOne(id, { total: 90, won: true }, at, {});
    assert.deepEqual([a.gained, a.capped], [10, true]);
    assert.equal((await awardOne(id, { total: 90, won: true }, at, {})).gained, 0);
    const z = await old();
    assert.equal((await awardOne(z, { total: 0, won: true }, at, {})).gained, 0);
    assert.equal((await User.findById(z).lean()).xp, undefined);
  });

  await t.test("two games ending at once both count", async () => {
    const id = await old();
    await Promise.all([1, 2, 3].map(() => awardOne(id, { total: 60, won: true }, at, {})));
    const u = await User.findById(id).lean();
    assert.deepEqual([u.xp, u.level, u.xpDay.earned, u.coins], [230, 3, 230, 17]);
  });

  await t.test("starting levels: الحلة only, once, and not games that already gave XP", async () => {
    await User.deleteMany({});
    await CoinTransaction.deleteMany({});
    const { backfill } = require("../scripts/backfillXp");
    const id = await old({ stats: { gamesPlayed: 20, gamesWon: 12 }, xp: 65, level: 2 });
    const pay = (type, createdAt, roomId) => ({ user: id, type, amount: 1, balance: 1, createdAt: new Date(createdAt), meta: { roomId } });
    await Room.collection.insertMany([{ roomId: "C", mode: "classic" }, { roomId: "H", mode: "hella" }]);
    await CoinTransaction.collection.insertMany([
      pay("game_win", "2026-06-01"), pay("game_win", "2026-06-01"), pay("game_complete", "2026-06-02"), // classic
      pay("game_win", "2026-12-20", "C"), pay("game_win", "2026-12-20", "H"),
    ]);
    const rec = (gameNumber, mode, xp) => ({ roomId: "R", gameNumber, mode, result: "2", endedAt: at, players: [{ user: id, outcome: "win", ...(xp && { xp }) }] });
    await GameRecord.collection.insertMany([rec(1, "classic"), rec(2, "hella"), rec(3, "hella", 65)]);
    // 20 games / 12 wins, minus classic 3/2, 1/1, 1/1 and the counted game 1/1.
    const want = 14 * 20 + 7 * 40;
    await backfill({ log: () => {} });
    assert.equal((await User.findById(id).lean()).xp, 65, "a dry run changes nothing");
    for (let i = 0; i < 2; i++) await backfill({ apply: true, log: () => {} });
    const u = await User.findById(id).lean();
    assert.deepEqual([u.xp, u.xpBackfilled, u.level, u.coins], [65 + want, want, levelFor(65 + want), 7]);
  });
});
