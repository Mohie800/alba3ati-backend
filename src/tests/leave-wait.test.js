// Leaving a running الحلة game on purpose. The socket part needs a Mongo it may wipe:
//   TEST_MONGO_URI=mongodb://127.0.0.1:27017/leave-wait-test node --test src/tests/leave-wait.test.js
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
const W = require("../api/services/leaveWait.service");

const until = async (what, fn, ms = 6000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`timed out: ${what}`);
};

test("the wait grows, then stays at the longest", () => {
  assert.deepEqual([0, 1, 2, 3, 4, 20].map(W.waitFor), [0, 5, 15, 30, 30, 30]);
  assert.deepEqual([1, 2, 5, 10, 15].map(W.minutesText), ["دقيقة", "دقيقتين", "5\u00a0دقايق", "10\u00a0دقايق", "15\u00a0دقيقة"]);
});

test("leave wait", { skip: !uri && "TEST_MONGO_URI is not set" }, async (t) => {
  await mongoose.connect(uri);
  await mongoose.connection.dropDatabase();
  const Room = require("../api/models/room.model");
  const User = require("../api/models/user.model");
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
    const u = await User.collection.insertOne({ name, referralCode: name, stats: {}, createdAt: new Date() });
    return open(String(u.insertedId));
  };
  const saved = async (c) => (await User.findById(c.id).lean()).leaveWait;
  const roomOf = (roomId) => Room.findOne({ roomId }).lean();
  const statusOf = async (c, roomId) => (await roomOf(roomId)).players.find((p) => String(p.player) === c.id).status;
  const create = async (c) => {
    c.last = {};
    c.s.emit("createRoom", c.id, { mode: "hella" });
    await until("an answer", () => c.last.roomCreated || c.last.joinError);
    return c.last.roomCreated?.room.roomId;
  };
  const game = async (guests, mode = "hella") => {
    const host = await player();
    host.s.emit("createRoom", host.id, { mode });
    const { room } = await until("room", () => host.last.roomCreated);
    const { roomId } = room;
    const others = [...guests];
    while (others.length < 6) others.push(await player());
    for (const p of others) p.s.emit("joinRoom", { roomId, player: p.id });
    await until("seated", async () => (await roomOf(roomId)).players.length === 7);
    if (mode === "hella") host.s.emit("startGame", { roomId });
    else await Room.updateOne({ roomId }, { status: "playing", gamePhase: "discussion", "players.$[].roleId": "2" });
    await until("started", async () => (await roomOf(roomId)).status === "playing");
    return { roomId, host, others };
  };
  const leave = async (c, roomId, opts) => {
    c.s.emit("home", c.id, opts);
    await until("left", async () => (await statusOf(c, roomId)) === "dead");
    await new Promise((r) => setTimeout(r, 80));
  };
  const free = (c) => User.updateOne({ _id: c.id }, { $set: { "leaveWait.until": new Date() } });

  t.after(async () => {
    io.shuttingDown = true;
    for (const c of clients) c.s.disconnect();
    await new Promise((r) => setTimeout(r, 300));
    io.close();
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
    setTimeout(() => process.exit(), 200).unref();
  });

  const p = await player();

  await t.test("first leave of the day is free, the second costs 5 minutes", async () => {
    const a = await game([p]);
    assert.deepEqual(await p.s.timeout(3000).emitWithAck("leaveCost", p.id), { minutes: 0 });
    await leave(p, a.roomId, { quit: true });
    assert.equal((await saved(p)).count, 1);
    assert.ok(!p.last.leaveWait);
    assert.equal(JSON.stringify(await until("others told", () => a.host.last.playerDisconnectDeath)).includes("leaveWait"), false);

    const b = await game([p]);
    assert.deepEqual(await p.s.timeout(3000).emitWithAck("leaveCost", p.id), { minutes: 5 });
    p.last = {};
    await leave(p, b.roomId, { quit: true });
    const { waitSeconds } = await until("told", () => p.last.leaveWait);
    assert.ok(waitSeconds > 290 && waitSeconds <= 300, String(waitSeconds));
  });

  await t.test("back from a dropped connection: the cost is known and leaving counts before rejoining", async () => {
    const q = await player();
    const { roomId } = await game([q]);
    q.s.disconnect();
    const back = open(q.id);
    assert.deepEqual(await back.s.timeout(3000).emitWithAck("leaveCost", q.id), { minutes: 0 });
    await leave(back, roomId, { quit: true });
    assert.equal((await saved(q)).count, 1);
  });

  await t.test("while waiting: no creating, joining or quick play; watching and the old game are open", async () => {
    assert.equal(await create(p), undefined);
    assert.ok(p.last.joinError.waitSeconds > 0);
    assert.match(p.last.joinError.message, /5\u00a0دقايق/);

    const host = await player();
    const waiting = await create(host);
    p.last = {};
    p.s.emit("joinRoom", { roomId: waiting, player: p.id });
    await until("join refused", () => p.last.joinError);
    assert.equal((await roomOf(waiting)).players.length, 1);

    p.last = {};
    p.s.emit("quickPlay", p.id);
    await until("quick play refused", () => p.last.joinError);

    const c = await game([]);
    p.last = {};
    p.s.emit("spectateRoom", { roomId: c.roomId, userId: p.id });
    await until("watching", () => p.last.spectatorJoined);
    await Room.updateOne({ roomId: c.roomId }, { gamePhase: "rematch" });
    p.s.emit("rematchJoin", { roomId: c.roomId });
    await until("rematch refused", () => p.last.rematchError?.waitSeconds);
    assert.equal((await roomOf(c.roomId)).players.length, 7);
    p.s.emit("home", p.id);

    await free(p);
    assert.ok(await create(p));
    p.s.emit("home", p.id);
  });

  await t.test("the count starts over the next day, and a running wait is kept", async () => {
    const q = await player();
    const day1 = new Date("2027-01-02T21:50:00Z"); // 23:50 in Khartoum
    await W.recordLeave(q.id, day1);
    await W.recordLeave(q.id, day1);
    await W.recordLeave(q.id, day1);
    assert.equal(await W.nextWait(q.id, day1), 30);
    const day2 = new Date("2027-01-02T22:01:00Z");
    assert.equal(await W.nextWait(q.id, day2), 0);
    await W.recordLeave(q.id, day2);
    assert.equal(await W.secondsLeft(q.id, day2), 4 * 60);
    assert.equal((await saved(q)).count, 1);
  });

  await t.test("not counted: a reopened app, a lost connection, leaving dead, classic", async () => {
    const [home, drop, dead, classic] = [await player(), await player(), await player(), await player()];
    const a = await game([home, drop, dead]);
    await leave(home, a.roomId);
    drop.s.disconnect();
    await Room.updateOne({ roomId: a.roomId, "players.player": dead.id }, { $set: { "players.$.status": "dead" } });
    await leave(dead, a.roomId, { quit: true });
    const b = await game([classic], "classic");
    await leave(classic, b.roomId, { quit: true });
    for (const c of [home, drop, dead, classic]) assert.equal((await saved(c))?.count, undefined);
  });
});
