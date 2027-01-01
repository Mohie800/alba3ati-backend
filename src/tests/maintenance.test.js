// Needs a throwaway Mongo: TEST_MONGO_URI=mongodb://127.0.0.1:27017/maintenance-test node --test src/tests/maintenance.test.js
process.env.NODE_ENV = "test";
process.env.HELLA_ENABLED = "1";
process.env.HELLA_PACKS_DIR = "none";
process.env.JWT_SECRET = process.env.JWT_SECRET || "test";

const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const mongoose = require("mongoose");
const { io: connect } = require("socket.io-client");

const uri = process.env.TEST_MONGO_URI;
if (uri && !/-test$/.test(uri)) throw new Error("TEST_MONGO_URI must name a database ending in -test");

const until = async (what, fn, tries = 150) => {
  for (let i = 0; i < tries; i++) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`timed out: ${what}`);
};

test("maintenance", { skip: !uri && "TEST_MONGO_URI is not set" }, async (t) => {
  await mongoose.connect(uri);
  await mongoose.connection.dropDatabase();
  const Room = require("../api/models/room.model");
  const User = require("../api/models/user.model");
  const AppSettings = require("../api/models/appSettings.model");
  const { withRoomLock } = require("../api/game/roomLock");
  const { rematchTimeout } = require("../api/game/rematch.game");
  t.mock.method(console, "log", () => {});
  const server = http.createServer();
  const io = require("../loaders/socket.io")(server);
  await new Promise((r) => server.listen(0, r));
  const url = `http://localhost:${server.address().port}`;

  let n = 0;
  const clients = [];
  const player = async () => {
    const name = `m${++n}`;
    const u = await User.collection.insertOne({ name, referralCode: name, stats: {}, createdAt: new Date() });
    const s = connect(url, { transports: ["websocket"], forceNew: true, reconnection: false, auth: { hella: "1" } });
    const c = { id: String(u.insertedId), s, last: {} };
    s.onAny((event, data) => (c.last[event] = data ?? true));
    clients.push(c);
    return c;
  };
  const maintenance = async (on) => {
    await AppSettings.updateOne({}, { maintenanceMode: on, maintenanceMessage: "بنصلّح" }, { upsert: true });
    AppSettings.clearCache();
  };
  const roomOf = (roomId) => Room.findOne({ roomId }).lean();
  const finished = async () => {
    const all = await Promise.all(Array.from({ length: 7 }, player));
    const [host] = all;
    host.s.emit("createRoom", host.id, { mode: "hella" });
    const { room } = await until("room", () => host.last.roomCreated);
    const { roomId } = room;
    for (const p of all.slice(1)) p.s.emit("joinRoom", { roomId, player: p.id });
    await until("seated", async () => (await roomOf(roomId)).players.length === 7);
    host.s.emit("startGame", { roomId });
    await until("started", async () => (await roomOf(roomId)).status === "playing");
    await Room.updateOne({ roomId }, { gamePhase: "gameOver", phaseEndsAt: null });
    for (const p of all) p.last = {};
    return { roomId, host, all };
  };
  const told = (c) => until("told", () => c.last.maintenanceMode);

  t.after(async () => {
    io.shuttingDown = true;
    for (const c of clients) c.s.disconnect();
    await new Promise((r) => setTimeout(r, 300));
    io.close();
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
    setTimeout(() => process.exit(), 200).unref();
  });

  await t.test("no rematch can be started", async () => {
    const { roomId, host } = await finished();
    await maintenance(true);
    host.s.emit("rematchStart", { roomId });
    assert.deepEqual(await told(host), { message: "بنصلّح" });
    assert.equal((await roomOf(roomId)).gamePhase, "gameOver");
    await maintenance(false);
    host.s.emit("rematchStart", { roomId });
    await until("rematch", async () => (await roomOf(roomId)).gamePhase === "rematch");
  });

  await t.test("switched on during the countdown: no yes, no begin, and the room closes with the notice", async () => {
    const { roomId, host, all } = await finished();
    host.s.emit("rematchStart", { roomId });
    await until("rematch", async () => (await roomOf(roomId)).gamePhase === "rematch");
    for (const p of all.slice(1, 6)) p.s.emit("rematchAccept", { roomId });
    await until("accepted", async () => (await roomOf(roomId)).rematchAccepted.length === 6);
    await maintenance(true);
    all[6].s.emit("rematchAccept", { roomId });
    await told(all[6]);
    assert.equal((await roomOf(roomId)).rematchAccepted.length, 6);
    host.s.emit("rematchBegin", { roomId });
    await told(host);
    assert.equal((await roomOf(roomId)).gamePhase, "rematch");
    await withRoomLock(roomId, () => rematchTimeout(io, roomId));
    await until("closed", () => all[1].last.roomClosed);
    assert.ok(all[1].last.maintenanceMode);
    assert.equal((await roomOf(roomId)).status, "ended");
    await maintenance(false);
  });

  await t.test("a waiting room can't start until it's over", async () => {
    const all = await Promise.all(Array.from({ length: 6 }, player));
    const [host] = all;
    for (const mode of ["hella", "classic"]) {
      for (const p of all) p.last = {};
      host.s.emit("createRoom", host.id, { mode });
      const { roomId } = (await until("room", () => host.last.roomCreated)).room;
      for (const p of all.slice(1)) p.s.emit("joinRoom", { roomId, player: p.id });
      await until("seated", async () => (await roomOf(roomId)).players.length === 6);
      await maintenance(true);
      host.s.emit("startGame", { roomId });
      await told(host);
      assert.equal((await roomOf(roomId)).status, "waiting");
      await maintenance(false);
      host.s.emit("startGame", { roomId });
      await until("started", async () => (await roomOf(roomId)).status === "playing");
    }
  });

  await t.test("the quick play countdown doesn't start a game", async () => {
    const all = await Promise.all(Array.from({ length: 8 }, player));
    for (const p of all) p.s.emit("quickPlay", p.id);
    await until("countdown", () => all[0].last.quickPlayCountdownTick);
    await maintenance(true);
    await until("told", () => all[0].last.maintenanceMode, 700);
    const room = await Room.findOne({ isQuickPlay: true, "players.player": all[0].id }).lean();
    assert.equal(room.status, "waiting");
    await maintenance(false);
  });

  await t.test("no new rooms, joining or watching; players in a room can come back", async () => {
    const host = await player();
    host.s.emit("createRoom", host.id, { mode: "hella" });
    const { room } = await until("room", () => host.last.roomCreated);
    await maintenance(true);
    const p = await player();
    for (const args of [["createRoom", p.id, { mode: "hella" }], ["joinRoom", { roomId: room.roomId, player: p.id }], ["spectateRoom", { roomId: room.roomId, userId: p.id }]]) {
      p.last = {};
      p.s.emit(...args);
      await told(p);
    }
    host.last = {};
    host.s.emit("joinRoom", { roomId: room.roomId, player: host.id });
    await until("back", () => host.last.roomJoined || host.last.roomRejoined || host.last.rejoinRoom);
    assert.ok(!host.last.maintenanceMode);
    await maintenance(false);
  });
});
