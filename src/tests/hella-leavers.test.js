// A leaver's open chores over real sockets. Needs a Mongo it may wipe:
//   TEST_MONGO_URI=mongodb://127.0.0.1:27017/hella-leavers-test node --test src/tests/hella-leavers.test.js
const uri = process.env.TEST_MONGO_URI;
process.env.NODE_ENV = "test";
process.env.HELLA_ENABLED = "1";
process.env.HELLA_PACKS_DIR = "none";
process.env.JWT_SECRET = process.env.JWT_SECRET || "test";

const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("http");
const mongoose = require("mongoose");
const { io: connect } = require("socket.io-client");
const R = require("../api/game/hella/rules.game");

const until = async (what, fn, ms = 6000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`timed out: ${what}`);
};

test("excused chores: done ones still count, open ones don't", () => {
  const chores = [
    { player: "a", done: true, fake: false },
    { player: "a", done: false, fake: false },
    { player: "b", done: true, fake: false },
    { player: "k", done: false, fake: true },
  ];
  assert.ok(!R.choresComplete(chores));
  assert.equal(R.excuseChores(chores, ["k2"]), false);
  assert.equal(R.excuseChores(chores, ["a"]), true);
  assert.deepEqual(R.choreProgress(chores), { done: 2, total: 2 });
  assert.ok(R.choresComplete(chores));
  // Back as a ghost and finishing one: never past the total.
  chores[1].done = true;
  assert.deepEqual(R.choreProgress(chores), { done: 3, total: 3 });
});

test("leavers", { skip: !uri && "TEST_MONGO_URI is not set" }, async (t) => {
  await mongoose.connect(uri);
  await mongoose.connection.dropDatabase();
  const Room = require("../api/models/room.model");
  const User = require("../api/models/user.model");
  const { endPhaseNow } = require("../api/game/timer.game");
  t.mock.method(console, "log", () => {});
  const server = http.createServer();
  const io = require("../loaders/socket.io")(server);
  await new Promise((r) => server.listen(0, r));
  const url = `http://localhost:${server.address().port}`;

  let n = 0;
  const clients = [];
  const open = (id) => {
    const s = connect(url, { transports: ["websocket"], forceNew: true, reconnection: false, auth: { hella: "1" } });
    const c = { id, s, last: {} };
    s.onAny((event, data) => (c.last[event] = data));
    clients.push(c);
    return c;
  };
  const player = async () => {
    const name = `p${++n}`;
    return open(String((await User.collection.insertOne({ name, referralCode: name, stats: {}, createdAt: new Date() })).insertedId));
  };
  const roomOf = (roomId) => Room.findOne({ roomId }).lean();
  const phase = (roomId, want) => until(want, async () => {
    const r = await roomOf(roomId);
    return r.gamePhase === want && r;
  });
  const publicOf = async (roomId) => (await Room.findOne({ roomId })).toJSON().hella;

  // A walking game with one dead villager who has one chore done.
  const game = async () => {
    const players = await Promise.all(Array.from({ length: 6 }, player));
    players[0].s.emit("createRoom", players[0].id, { mode: "hella" });
    const { room: { roomId } } = await until("room", () => players[0].last.roomCreated);
    for (const p of players.slice(1)) p.s.emit("joinRoom", { roomId, player: p.id });
    await until("seated", async () => (await roomOf(roomId)).players.length === 6);
    players[0].s.emit("startGame", { roomId });
    const r = await phase(roomId, "walk");
    const dead = r.players.find((p) => p.roleId === R.HELLA_VILLAGER && String(p.player) !== players[0].id);
    const id = String(dead.player);
    const mine = r.hella.chores.findIndex((c) => c.player === id);
    await Room.updateOne({ roomId, "players.player": dead.player }, { "players.$.status": "dead", [`hella.chores.${mine}.done`]: true });
    return { roomId, players, ghost: players.find((p) => p.id === id), total: R.choreProgress(r.hella.chores).total, open: r.hella.chores.filter((c) => c.player === id).length - 1 };
  };
  const leave = async (g) => {
    g.ghost.s.emit("home", g.ghost.id);
    await until("marked left", async () => (await roomOf(g.roomId)).hella.left.includes(g.ghost.id));
  };
  const finishOthers = (g) =>
    Room.updateOne({ roomId: g.roomId }, { "hella.chores.$[c].done": true }, { arrayFilters: [{ "c.player": { $ne: g.ghost.id }, "c.fake": false }] });

  t.after(async () => {
    io.shuttingDown = true;
    for (const c of clients) c.s.disconnect();
    await new Promise((r) => setTimeout(r, 300));
    io.close();
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
    setTimeout(() => process.exit(), 200).unref();
  });

  await t.test("the total drops at the meeting, not before, and nothing leaks", async () => {
    const g = await game();
    await leave(g);
    let pub = await publicOf(g.roomId);
    assert.deepEqual(pub.progress, { done: 1, total: g.total });
    assert.ok(!("left" in pub));
    await endPhaseNow(io, g.roomId);
    await phase(g.roomId, "meeting");
    pub = await publicOf(g.roomId);
    assert.deepEqual(pub.progress, { done: 1, total: g.total - g.open });
  });

  await t.test("the villagers win at the meeting when only the leaver's chores were open", async () => {
    const g = await game();
    await finishOthers(g);
    await leave(g);
    assert.equal((await roomOf(g.roomId)).gamePhase, "walk");
    await endPhaseNow(io, g.roomId);
    const r = await phase(g.roomId, "gameOver");
    assert.equal(r.gameResult, "2");
  });

  await t.test("leaving during the discussion counts from the next walk", async () => {
    const g = await game();
    await endPhaseNow(io, g.roomId);
    await phase(g.roomId, "meeting");
    await endPhaseNow(io, g.roomId);
    await phase(g.roomId, "discussion");
    await leave(g);
    await Room.updateOne({ roomId: g.roomId }, { gamePhase: "voteResults" });
    await require("../api/game/results.game").nightResults(io, g.roomId, true);
    await phase(g.roomId, "walk");
    assert.equal((await publicOf(g.roomId)).progress.total, g.total - g.open);
  });

  await t.test("coming back before the meeting keeps the chores", async () => {
    const g = await game();
    await leave(g);
    const back = open(g.ghost.id);
    back.s.emit("joinRoom", { roomId: g.roomId, player: back.id });
    await until("back", () => back.last.gameReconnected);
    assert.deepEqual((await roomOf(g.roomId)).hella.left, []);
    await endPhaseNow(io, g.roomId);
    await phase(g.roomId, "meeting");
    assert.equal((await publicOf(g.roomId)).progress.total, g.total);
  });

  await t.test("the end of a game gives XP, a star and a record; a ghost who left gets a quarter less", async () => {
    const g = await game();
    const GameRecord = require("../api/models/gameRecord.model");
    await finishOthers(g);
    await leave(g);
    await until("flagged", async () => (await roomOf(g.roomId)).players.some((p) => p.leftDead));
    assert.ok((await Room.findOne({ roomId: g.roomId })).toJSON().players.every((p) => !("leftDead" in p)));
    await Room.updateOne({ roomId: g.roomId }, { "deal.at": new Date(Date.now() - 300000) });
    await endPhaseNow(io, g.roomId);
    const r = await phase(g.roomId, "gameOver");
    const stay = g.players.find((c) => c !== g.ghost && r.players.find((p) => String(p.player) === c.id).roleId !== "1");
    const over = await until("told", () => stay.last.gameOver);
    const row = (id) => over.room.hella.scores.find((s) => s.player === id);
    const done = r.hella.chores.filter((c) => c.player === stay.id && !c.fake).length;
    assert.equal(row(stay.id).total, 60 + done * 5);
    assert.deepEqual([row(g.ghost.id).total, row(g.ghost.id).leftCut], [49, 16]); // 20 + 40 + one chore, less a quarter
    assert.equal(over.xp[stay.id].gained, row(stay.id).total + 50);
    assert.equal(over.coinRewards[stay.id].newBalance, over.xp[stay.id].balance);
    assert.ok(over.room.hella.star && over.room.hella.star !== g.ghost.id);
    const seat = over.room.players.find((p) => p.player._id === stay.id).player;
    assert.equal(seat.level, over.xp[stay.id].to.level);
    assert.ok(!("xpDay" in seat));
    assert.equal((await User.findById(g.ghost.id).lean()).xp, 99);
    const rec = await GameRecord.findOne({ roomId: g.roomId }).lean();
    const mine = rec.players.find((p) => String(p.user) === g.ghost.id);
    assert.deepEqual([mine.leftDead, mine.chores, mine.xp], [true, 1, 49]);
  });

  await t.test("a living villager who leaves is excused too", async () => {
    const g = await game();
    await Room.updateOne({ roomId: g.roomId, "players.player": g.ghost.id }, { "players.$.status": "alive" });
    await leave(g);
    await endPhaseNow(io, g.roomId);
    await phase(g.roomId, "meeting");
    assert.equal((await publicOf(g.roomId)).progress.total, g.total - g.open);
  });
});
