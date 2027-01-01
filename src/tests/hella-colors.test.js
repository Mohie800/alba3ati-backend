// The socket part needs a Mongo it may wipe:
//   TEST_MONGO_URI=mongodb://127.0.0.1:27017/hella-colors-test node --test src/tests/hella-colors.test.js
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
const { COLOR_COUNT, assignColors, releaseColors, reclaimColors } = require("../api/game/hella/colors.game");

const roomWith = (...colors) => ({
  mode: "hella",
  status: "waiting",
  players: colors.map((color, i) => ({ player: `u${i}`, color })),
});
const colorsOf = (r) => r.players.map((p) => p.color);

test("a full room gets a different colour each", () => {
  const r = roomWith(...Array(12).fill(null));
  assignColors(r);
  assert.equal(new Set(colorsOf(r)).size, 12);
  assert.ok(colorsOf(r).every((c) => c >= 0 && c < COLOR_COUNT));
});

test("the last chosen colour comes back only when it's free", () => {
  const r = roomWith(3, null, null, null);
  assignColors(r, new Map([["u1", 5], ["u2", 3], ["u3", 5]]), () => 0);
  assert.deepEqual(colorsOf(r), [3, 5, 0, 1]);
});

test("a leaver holds no colour until they play again", () => {
  const r = roomWith(2, 4);
  releaseColors([r.players[1]]);
  assignColors(r);
  assert.deepEqual(colorsOf(r), [2, -1]);
  reclaimColors(r.players);
  assignColors(r, new Map([["u1", 4]]));
  assert.deepEqual(colorsOf(r), [2, 4]);
});

test("classic rooms have no colours", () => {
  const r = { ...roomWith(null), mode: "classic" };
  assignColors(r);
  assert.deepEqual(colorsOf(r), [null]);
});

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (what, fn, ms = 6000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await wait(20);
  }
  throw new Error(`timed out: ${what}`);
};

test("colours over sockets", { skip: !uri && "TEST_MONGO_URI is not set" }, async (t) => {
  await mongoose.connect(uri);
  await mongoose.connection.dropDatabase();
  const Room = require("../api/models/room.model");
  const User = require("../api/models/user.model");
  const { withRoomLock } = require("../api/game/roomLock");
  const { PLAYER_POPULATE } = require("../api/game/roomUtils");
  const { finishGame } = require("../api/game/results.game");
  const { matchInfo } = require("../api/game/hella/phases.game");
  t.mock.method(console, "log", () => {});
  const server = http.createServer();
  const io = require("../loaders/socket.io")(server);
  await new Promise((r) => server.listen(0, r));

  const clients = [];
  const player = async (hellaColor = null) => {
    const name = `c${clients.length}`;
    const u = await User.collection.insertOne({ name, referralCode: name, stats: {}, hellaColor, createdAt: new Date() });
    const s = connect(`http://localhost:${server.address().port}`, { transports: ["websocket"], forceNew: true, reconnection: false, auth: { hella: "1" } });
    const c = { id: String(u.insertedId), s, last: {} };
    s.onAny((event, data) => (c.last[event] = data));
    clients.push(c);
    return c;
  };
  t.after(async () => {
    io.shuttingDown = true;
    for (const c of clients) c.s.disconnect();
    await wait(300);
    io.close();
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
    setTimeout(() => process.exit(), 200).unref();
  });

  const roomOf = () => Room.findOne({ roomId }).lean();
  const colorOf = async (c) => (await roomOf()).players.find((p) => String(p.player) === c.id)?.color;
  const pick = (c, color) => c.s.timeout(5000).emitWithAck("hellaPickColor", { roomId, color });
  const unique = async () => {
    const held = (await roomOf()).players.map((p) => p.color).filter((x) => x >= 0);
    assert.equal(new Set(held).size, held.length);
  };

  const host = await player(7);
  host.s.emit("createRoom", host.id, { mode: "hella" });
  const { roomId } = (await until("room", () => host.last.roomCreated)).room;
  const ps = [host];
  for (let i = 1; i < 6; i++) ps.push(await player(7)); // everyone likes the host's colour
  for (const p of ps.slice(1)) p.s.emit("joinRoom", { roomId, player: p.id });
  await until("seated", async () => (await roomOf()).players.length === 6 && ps.slice(1).every((p) => p.last.roomJoined));

  await t.test("joining gives each player a colour and shows it to them", async () => {
    assert.equal(await colorOf(host), 7);
    await unique();
    const shown = ps[1].last.roomJoined.players.find((p) => p.player._id === ps[1].id).color;
    assert.equal(shown, await colorOf(ps[1]));
    assert.ok(shown >= 0);
  });

  await t.test("two taps on one colour: one gets it", async () => {
    const held = (await roomOf()).players.map((p) => p.color);
    const free = [...Array(COLOR_COUNT).keys()].find((c) => !held.includes(c));
    const acks = await Promise.all([pick(ps[1], free), pick(ps[2], free)]);
    assert.deepEqual(acks.map((a) => a.ok).sort(), [false, true]);
    assert.equal(acks.find((a) => !a.ok).reason, "taken");
    await unique();
    await until("told", () => host.last.hellaColor?.color === free);
    const winner = ps[1 + acks.findIndex((a) => a.ok)];
    assert.equal((await User.findById(winner.id).lean()).hellaColor, free);
  });

  await t.test("bad picks are refused", async () => {
    for (const bad of [-1, COLOR_COUNT, 1.5, "3", null]) assert.equal((await pick(host, bad)).ok, false);
    const outsider = await player();
    assert.equal((await pick(outsider, 0)).ok, false);
  });

  await t.test("colours lock in the game and reach the village", async () => {
    await wait(1000); // the bad picks used up the tap limit
    const before = (await roomOf()).players.map((p) => p.color);
    host.s.emit("startGame", { roomId });
    await until("started", async () => (await roomOf()).status === "playing");
    assert.equal((await pick(host, 7)).reason, "locked");
    const room = await Room.findOne({ roomId }).populate(PLAYER_POPULATE);
    assert.deepEqual(matchInfo(room).players.map((p) => p.color), before);
  });

  await t.test("rematch: stayers keep theirs, a leaver's is free, a watcher gets one and can change it", async () => {
    const watcher = await player();
    watcher.s.emit("spectateRoom", { roomId, userId: watcher.id });
    await until("watching", () => watcher.last.spectatorJoined);
    await withRoomLock(roomId, async () => finishGame(io, await Room.findOne({ roomId }).populate(PLAYER_POPULATE), "2"));
    const kept = await colorOf(ps[1]);
    const lost = await colorOf(ps[5]);
    ps[5].s.emit("home", ps[5].id);
    await until("released", async () => (await colorOf(ps[5])) === -1);

    host.s.emit("rematchStart", { roomId });
    await until("rematch", async () => (await roomOf()).gamePhase === "rematch");
    watcher.s.emit("rematchJoin", { roomId });
    await until("seated", () => watcher.last.rematchJoined);
    assert.ok((await colorOf(watcher)) >= 0);
    assert.equal((await pick(watcher, kept)).reason, "taken");
    assert.equal((await pick(watcher, lost)).ok, true);

    for (const p of ps.slice(1, 5)) p.s.emit("rematchAccept", { roomId });
    await until("accepted", async () => (await roomOf()).rematchAccepted.length === 6);
    host.s.emit("rematchBegin", { roomId });
    await until("walk", async () => (await roomOf()).gamePhase === "walk");
    assert.equal(await colorOf(ps[1]), kept);
    assert.equal(await colorOf(watcher), lost);
    assert.equal(await colorOf(ps[5]), undefined);
    await unique();
  });
});
