// Rematch seats and the second room over real sockets. Needs a Mongo it may wipe:
//   TEST_MONGO_URI=mongodb://127.0.0.1:27099/second-room-test node --test src/tests/second-room.test.js
const uri = process.env.TEST_MONGO_URI;
process.env.NODE_ENV = "test";
process.env.HELLA_ENABLED = "1";
process.env.HELLA_PACKS_DIR = "none"; // no pack: a hella game starts without readiness checks
process.env.JWT_SECRET = process.env.JWT_SECRET || "test";

const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("http");
const mongoose = require("mongoose");
const { io: connect } = require("socket.io-client");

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

test("second room", { skip: !uri && "TEST_MONGO_URI is not set" }, async (t) => {
  await mongoose.connect(uri);
  await mongoose.connection.dropDatabase();
  const Room = require("../api/models/room.model");
  const User = require("../api/models/user.model");
  const Friendship = require("../api/models/friendship.model");
  const { withRoomLock } = require("../api/game/roomLock");
  const { PLAYER_POPULATE } = require("../api/game/roomUtils");
  const { finishGame } = require("../api/game/results.game");
  const { recoverActiveRooms } = require("../api/game/recovery.game");
  const { endPhaseNow } = require("../api/game/timer.game");

  const log = t.mock.method(console, "log", () => {});
  const errors = t.mock.method(console, "error", (...a) => process.stderr.write(`${a.map(String).join(" ")}\n`));
  const server = http.createServer();
  const io = require("../loaders/socket.io")(server);
  await new Promise((r) => server.listen(0, r));
  const url = `http://localhost:${server.address().port}`;

  let n = 0;
  const clients = [];
  const open = (id, name) => {
    const s = connect(url, { transports: ["websocket"], forceNew: true, reconnection: false, auth: { hella: "1" } });
    const c = { id, name, s, log: [], last: {} };
    s.onAny((event, data) => {
      if (event === "rematchUpdate" && !c.last.rematchJoined) {
        c.updateBeforeSeat ||= data.room.players.some((p) => String(p.player?._id ?? p.player) === id);
      }
      c.log.push(event);
      c.last[event] = data;
    });
    clients.push(c);
    return c;
  };
  const player = async () => {
    const name = `p${++n}`;
    const u = await User.collection.insertOne({ name, referralCode: name, stats: {}, createdAt: new Date() });
    return open(String(u.insertedId), name);
  };
  const people = (count) => Promise.all(Array.from({ length: count }, player));
  const ask = (c, event, roomId) => c.s.timeout(5000).emitWithAck(event, { roomId });
  const roomOf = (roomId) => Room.findOne({ roomId }).lean();
  const seats = (r) => r.players.map((p) => String(p.player));
  const watch = async (c, roomId) => {
    c.s.emit("spectateRoom", { roomId, userId: c.id });
    await until(`${c.name} watching`, () => c.last.spectatorJoined);
  };
  const state = (c, check) => until("second room state", () => c.last.secondRoomState && check(c.last.secondRoomState) && c.last.secondRoomState);

  // A running game with `count` players; players[0] hosts.
  const game = async (count, mode = "hella") => {
    const players = await people(count);
    const [host] = players;
    host.s.emit("createRoom", host.id, { mode });
    const { room } = await until("room", () => host.last.roomCreated);
    for (const p of players.slice(1)) p.s.emit("joinRoom", { roomId: room.roomId, player: p.id });
    await until("everyone seated", async () => (await roomOf(room.roomId)).players.length === count);
    if (mode === "hella") host.s.emit("startGame", { roomId: room.roomId });
    else await Room.updateOne({ roomId: room.roomId }, { status: "playing", gamePhase: "discussion", "players.$[].roleId": "2" });
    await until("started", async () => (await roomOf(room.roomId)).status === "playing");
    return { players, host, roomId: room.roomId };
  };
  const gameOver = async (roomId) => {
    await withRoomLock(roomId, async () => finishGame(io, await Room.findOne({ roomId }).populate(PLAYER_POPULATE), "2"));
    assert.equal((await roomOf(roomId)).gamePhase, "gameOver");
  };
  const rematch = async (host, roomId) => {
    host.s.emit("rematchStart", { roomId });
    await until("rematch", async () => (await roomOf(roomId)).gamePhase === "rematch");
  };
  const moved = (cs) =>
    until("moved", () => cs.every((c) => c.last.secondRoomMoved && c.last.roomJoined?.roomId === c.last.secondRoomMoved.room.roomId));

  t.after(async () => {
    io.shuttingDown = true;
    for (const c of clients) c.s.disconnect();
    await wait(300);
    io.close();
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
    setTimeout(() => process.exit(), 200).unref();
  });

  await t.test("a leaver's seat goes to a watcher in the rematch", async () => {
    const { players, host, roomId } = await game(12);
    const [w1, w2] = await people(2);
    await watch(w1, roomId);
    await watch(w2, roomId);
    await gameOver(roomId);
    players[5].s.emit("home", players[5].id);
    await rematch(host, roomId);
    w1.s.emit("rematchJoin", { roomId });
    await until("w1 seated", () => w1.last.rematchJoined);
    let r = await roomOf(roomId);
    assert.equal(r.players.length, 12);
    assert.ok(seats(r).includes(w1.id) && !seats(r).includes(players[5].id));

    // Every seat held now: the next watcher queues, and gets the next seat that frees up.
    w2.s.emit("rematchJoin", { roomId });
    await until("w2 queued", async () => (await roomOf(roomId)).rematchQueue.includes(w2.id));
    assert.ok(!w2.last.rematchJoined);
    players[6].s.emit("rematchAccept", { roomId });
    await until("accepted", async () => (await roomOf(roomId)).rematchAccepted.includes(players[6].id));
    players[6].s.emit("home", players[6].id);
    await until("w2 seated", () => w2.last.rematchJoined);
    // Told before the room update that takes them off the line, or the app offers the seat again.
    await until("room told", () => w2.log.lastIndexOf("rematchUpdate") > w2.log.indexOf("rematchJoined"));
    assert.ok(!w2.updateBeforeSeat);
    r = await roomOf(roomId);
    assert.equal(r.players.length, 12);
    assert.ok(!r.rematchAccepted.includes(players[6].id));
    assert.deepEqual(r.rematchQueue, []);
  });

  await t.test("queued watchers fill the seats of players who never accepted", async () => {
    const { players, host, roomId } = await game(12);
    const ws = await people(3);
    for (const w of ws) await watch(w, roomId);
    await gameOver(roomId);
    await rematch(host, roomId);
    for (const w of ws) w.s.emit("rematchJoin", { roomId });
    await until("queued", async () => (await roomOf(roomId)).rematchQueue.length === 3);
    for (const p of players.slice(1, 10)) p.s.emit("rematchAccept", { roomId });
    await until("ten in", async () => (await roomOf(roomId)).rematchAccepted.length === 10);
    host.s.emit("rematchBegin", { roomId });
    await until("walking", async () => (await roomOf(roomId)).gamePhase === "walk");
    const r = await roomOf(roomId);
    assert.equal(r.players.length, 12);
    assert.deepEqual(ws.map((w) => seats(r).includes(w.id)), [true, true, false]);
    assert.ok(r.players.every((p) => p.roleId));
    await until("told", () => ws[0].last.rematchBegin);
    assert.ok(ws[0].log.indexOf("rematchJoined") >= 0 && ws[0].log.indexOf("rematchJoined") < ws[0].log.indexOf("rematchBegin"));
    assert.ok(!ws[2].last.rematchJoined);
  });

  await t.test("a player who drops for a moment keeps their seat", async () => {
    const { players, host, roomId } = await game(12);
    const [w] = await people(1);
    await watch(w, roomId);
    await gameOver(roomId);
    players[4].s.disconnect();
    await wait(200);
    await rematch(host, roomId);
    w.s.emit("rematchJoin", { roomId });
    await until("queued", async () => (await roomOf(roomId)).rematchQueue.includes(w.id));
    assert.ok(seats(await roomOf(roomId)).includes(players[4].id));
  });

  await t.test("five sign-ups open a room and move everyone together", async () => {
    const { players, host, roomId } = await game(12);
    const ws = await people(4);
    for (const w of ws) await watch(w, roomId);
    await state(ws[0], (s) => s.offered && s.need === 5 && !s.openRoomId);
    for (const w of ws) assert.deepEqual(await ask(w, "secondRoomJoin", roomId), { ok: true });
    await state(ws[0], (s) => s.ids.length === 4);
    // Signing up twice counts once; players can't sign up mid-game.
    await ask(ws[0], "secondRoomJoin", roomId);
    assert.equal((await ask(players[3], "secondRoomJoin", roomId)).ok, false);
    await gameOver(roomId);
    assert.equal((await ask(host, "secondRoomJoin", roomId)).reason, "not_allowed");

    assert.deepEqual(await ask(players[3], "secondRoomJoin", roomId), { ok: true });
    const five = [...ws, players[3]];
    await moved(five);
    const childId = ws[0].last.secondRoomMoved.room.roomId;
    await until("counted", async () => (await roomOf(childId)).activePlayers === 5);
    const child = await roomOf(childId);
    assert.equal(child.host, ws[0].id);
    assert.equal(child.mode, "hella");
    assert.equal(child.status, "waiting");
    assert.deepEqual(seats(child).sort(), five.map((c) => c.id).sort());
    const parent = await until("left", async () => {
      const r = await roomOf(roomId);
      return r.spectators.length === 0 && r;
    });
    assert.deepEqual(parent.secondRoomIds, []);
    assert.equal(parent.status, "playing");

    // It's open: another player walks straight in, and its game can start.
    await state(players[7], (s) => s.openRoomId === childId);
    assert.deepEqual(await ask(players[7], "secondRoomJoin", roomId), { ok: true });
    await moved([players[7]]);
    assert.equal((await roomOf(childId)).players.length, 6);
    ws[0].s.emit("startGame", { roomId: childId });
    await until("child started", async () => (await roomOf(childId)).status === "playing");
    await state(players[8], (s) => !s.openRoomId);
    await rematch(host, roomId);
  });

  await t.test("places in line: cancel, leave, drop and come back, accept the rematch", async () => {
    const { players, host, roomId } = await game(12);
    const ws = await people(5);
    for (const w of ws) await watch(w, roomId);
    for (const w of ws.slice(0, 4)) await ask(w, "secondRoomJoin", roomId);
    await ask(ws[0], "secondRoomCancel", roomId);
    await state(ws[4], (s) => s.ids.length === 3 && !s.ids.includes(ws[0].id));
    ws[1].s.emit("home", ws[1].id);
    await state(ws[4], (s) => s.ids.length === 2);
    ws[2].s.disconnect();
    await state(ws[4], (s) => s.ids.length === 1);
    const back = open(ws[2].id, "back");
    await watch(back, roomId);
    await state(ws[4], (s) => s.ids.length === 2 && s.ids[0] === ws[2].id);

    await gameOver(roomId);
    await ask(players[2], "secondRoomJoin", roomId);
    await rematch(host, roomId);
    players[2].s.emit("rematchAccept", { roomId });
    await state(ws[4], (s) => !s.ids.includes(players[2].id));
    await ask(players[2], "secondRoomJoin", roomId);
    assert.ok(!(await roomOf(roomId)).rematchAccepted.includes(players[2].id));

    // Two seats are left for three people in line; the third keeps their place.
    for (const p of players.slice(3)) p.s.emit("rematchAccept", { roomId });
    await until("accepted", async () => (await roomOf(roomId)).rematchAccepted.length === 10);
    host.s.emit("rematchBegin", { roomId });
    await until("walking", async () => (await roomOf(roomId)).gamePhase === "walk");
    const r = await roomOf(roomId);
    assert.ok(seats(r).includes(ws[2].id) && seats(r).includes(ws[3].id), "first in line got the free seats");
    assert.ok(!seats(r).includes(players[2].id));
    assert.deepEqual(r.secondRoomIds, [players[2].id]);
    assert.ok(r.spectators.some((s) => String(s.user) === players[2].id), "already a watcher");
    players[2].s.emit("spectateRoom", { roomId, userId: players[2].id });
    await until("now watching", () => players[2].last.spectatorJoined);
  });

  await t.test("no second room while everyone fits", async () => {
    const { roomId } = await game(8);
    const ws = await people(3);
    for (const w of ws) await watch(w, roomId);
    assert.equal((await state(ws[0], () => true)).offered, false);
    assert.equal((await ask(ws[0], "secondRoomJoin", roomId)).reason, "has_seats");
  });

  await t.test("the host is someone nobody in the group blocks", async () => {
    const { roomId } = await game(12);
    const ws = await people(5);
    await Friendship.create({ requester: ws[3].id, recipient: ws[0].id, status: "blocked" });
    for (const w of ws) await watch(w, roomId);
    for (const w of ws) await ask(w, "secondRoomJoin", roomId);
    await moved(ws);
    const childId = ws[0].last.secondRoomMoved.room.roomId;
    assert.equal((await roomOf(childId)).host, ws[1].id);

    const [blocked] = await people(1);
    await Friendship.create({ requester: ws[1].id, recipient: blocked.id, status: "blocked" });
    await watch(blocked, roomId);
    assert.equal((await ask(blocked, "secondRoomJoin", roomId)).reason, "blocked");
    assert.equal(blocked.last.secondRoomMoved, undefined);
  });

  await t.test("someone who missed the move is put in the second room when they return", async () => {
    const { roomId } = await game(12);
    const ws = await people(5);
    for (const w of ws) await watch(w, roomId);
    for (const w of ws.slice(0, 4)) await ask(w, "secondRoomJoin", roomId);
    ws[4].s.emit("secondRoomJoin", { roomId });
    await moved(ws.slice(0, 4));
    const childId = ws[1].last.secondRoomMoved.room.roomId;
    ws[1].s.disconnect();
    await wait(150);
    const back = open(ws[1].id, "back");
    back.s.emit("spectateRoom", { roomId, userId: back.id });
    await until("back in the second room", () => back.last.roomJoined?.roomId === childId);
    assert.ok(back.last.secondRoomMoved && !back.last.spectatorJoined);

    // Leaving it on purpose lets them watch the first room again.
    back.s.emit("home", back.id);
    await until("out", async () => !seats(await roomOf(childId)).includes(back.id));
    await watch(back, roomId);
  });

  await t.test("a host who vanishes during the move doesn't close the room", async () => {
    const { roomId } = await game(12);
    const ws = await people(5);
    for (const w of ws) await watch(w, roomId);
    for (const w of ws.slice(0, 4)) await ask(w, "secondRoomJoin", roomId);
    // In the first signer's queue ahead of the move: they go home.
    const hostSocket = [...io.sockets.sockets.values()].find((s) => s.playerId === ws[0].id);
    const { inRoomQueue } = require("../api/game/roomQueue");
    let release;
    inRoomQueue(hostSocket, () => new Promise((r) => (release = r)));
    ws[0].s.emit("home", ws[0].id);
    await wait(50);
    await ask(ws[4], "secondRoomJoin", roomId);
    release();
    await moved(ws.slice(1));
    const childId = ws[1].last.secondRoomMoved.room.roomId;
    const child = await until("new host", async () => {
      const r = await roomOf(childId);
      return r.host !== ws[0].id && r;
    });
    assert.equal(child.status, "waiting");
    assert.ok(!seats(child).includes(ws[0].id));
    await until("told", () => ws[1].last.hostMigrated?.newHostId === child.host);
  });

  await t.test("the first room's host leaving keeps it open and the line in place", async () => {
    const { players, host, roomId } = await game(12);
    const ws = await people(4);
    for (const w of ws) await watch(w, roomId);
    for (const w of ws) await ask(w, "secondRoomJoin", roomId);
    await gameOver(roomId);
    host.s.emit("home", host.id);
    await until("told", () => ws.every((w) => w.last.hostMigrated?.newHostId === players[1].id));
    await state(ws[0], (s) => s.ids.length === 4 && s.offered);
    assert.ok(ws.every((w) => !w.log.includes("roomClosed")));
  });

  await t.test("a full second room refuses, and once it starts a third can open", async () => {
    const { roomId } = await game(12);
    const first = await people(5);
    for (const w of first) await watch(w, roomId);
    for (const w of first) await ask(w, "secondRoomJoin", roomId);
    await moved(first);
    const childId = first[0].last.secondRoomMoved.room.roomId;
    const more = await people(8);
    for (const w of more) await watch(w, roomId);
    const answers = await Promise.all(more.map((w) => ask(w, "secondRoomJoin", roomId)));
    await until("filled", async () => (await roomOf(childId)).players.length === 12);
    // Seven fit; the eighth is the first in line for the next one.
    assert.equal(answers.filter((a) => a.ok).length, 8);
    await until("seven moved", () => more.filter((w) => w.last.secondRoomMoved).length === 7);
    const left = more.find((w) => !w.last.secondRoomMoved);
    const next = await people(4);
    for (const w of next) await watch(w, roomId);
    for (const w of next) await ask(w, "secondRoomJoin", roomId);
    await moved([left, ...next]);
    const third = left.last.secondRoomMoved.room.roomId;
    assert.notEqual(third, childId);
    assert.equal((await roomOf(third)).players.length, 5);
    assert.equal((await roomOf(third)).host, left.id);
  });

  await t.test("a second room that closes stops being offered", async () => {
    const { roomId } = await game(12);
    const ws = await people(6);
    for (const w of ws) await watch(w, roomId);
    for (const w of ws.slice(0, 5)) await ask(w, "secondRoomJoin", roomId);
    await moved(ws.slice(0, 5));
    await state(ws[5], (s) => s.openRoomId);
    const childId = ws[0].last.secondRoomMoved.room.roomId;
    ws[0].s.emit("home", ws[0].id);
    await until("next host", () => ws[1].last.hostMigrated?.newHostId === ws[1].id);
    for (const w of ws.slice(1, 5)) w.s.emit("home", w.id);
    await until("closed", async () => (await roomOf(childId)).status === "ended");
    await state(ws[5], (s) => !s.openRoomId);
  });

  await t.test("bad requests are refused, never thrown", async () => {
    const { roomId } = await game(12);
    const [w, stranger] = await people(2);
    await watch(w, roomId);
    for (const arg of [undefined, null, {}, { roomId: 5 }, { roomId: { $ne: null } }, { roomId: "nope" }]) {
      assert.equal((await stranger.s.timeout(5000).emitWithAck("secondRoomJoin", arg)).ok, false);
    }
    assert.equal((await ask(stranger, "secondRoomCancel", roomId)).ok, false);
    stranger.s.emit("secondRoomJoin", { roomId }); // no ack
    assert.deepEqual((await roomOf(roomId)).secondRoomIds, []);
  });

  await t.test("nobody waits for a second room while the next game has seats", async () => {
    const { players, host, roomId } = await game(12);
    const ws = await people(3);
    for (const w of ws) await watch(w, roomId);
    for (const w of ws) await ask(w, "secondRoomJoin", roomId);
    await gameOver(roomId);
    await ask(players[1], "secondRoomJoin", roomId);
    await rematch(host, roomId);
    for (const p of players.slice(2, 8)) p.s.emit("rematchAccept", { roomId });
    await until("seven in", async () => (await roomOf(roomId)).rematchAccepted.length === 7);
    host.s.emit("rematchBegin", { roomId });
    await until("walking", async () => (await roomOf(roomId)).gamePhase === "walk");
    const r = await roomOf(roomId);
    const line = [...ws, players[1]];
    assert.equal(r.players.length, 11);
    assert.equal(new Set(seats(r)).size, 11);
    assert.ok(line.every((w) => seats(r).includes(w.id)));
    assert.ok(r.players.every((p) => p.roleId));
    assert.deepEqual(r.secondRoomIds, []);
    assert.deepEqual(r.spectators, []);
    await until("told", () => line.every((w) => w.last.rematchBegin));
    for (const w of ws) assert.ok(w.log.indexOf("rematchJoined") >= 0 && w.log.indexOf("rematchJoined") < w.log.indexOf("rematchBegin"));
  });

  // A lobby with `count` players; players[0] hosts.
  const lobby = async (count) => {
    const players = await people(count);
    players[0].s.emit("createRoom", players[0].id, { mode: "hella" });
    const { room } = await until("room", () => players[0].last.roomCreated);
    for (const p of players.slice(1)) {
      p.s.emit("joinRoom", { roomId: room.roomId, player: p.id });
      await until("seated", () => p.last.roomJoined);
    }
    return { players, roomId: room.roomId };
  };
  const { startGracePeriod, startWaitingGracePeriod } = require("../api/game/disconnect.game");
  const hostIs = (c, watchers) => until("new host", () => watchers.every((w) => w.last.hostMigrated?.newHostId === c.id));

  await t.test("host leaves the lobby: the next player hosts and can start; the last one out closes it", async () => {
    const { players, roomId } = await lobby(6);
    players[0].s.emit("home", players[0].id);
    await hostIs(players[1], players.slice(1));
    let r = await roomOf(roomId);
    assert.equal(r.host, players[1].id);
    assert.equal(r.players.length, 5);
    assert.ok(!players[1].log.includes("roomClosed"));
    // Back as an ordinary player.
    players[0].s.emit("joinRoom", { roomId, player: players[0].id });
    await until("back", async () => (await roomOf(roomId)).players.length === 6);
    assert.equal((await roomOf(roomId)).host, players[1].id);
    players[0].s.emit("startGame", { roomId });
    await wait(150);
    assert.equal((await roomOf(roomId)).status, "waiting", "the old host can't start");
    players[1].s.emit("startGame", { roomId });
    await until("started", async () => (await roomOf(roomId)).status === "playing");

    const alone = await lobby(2);
    for (const p of alone.players) p.s.emit("home", p.id);
    await until("ended", async () => (await roomOf(alone.roomId)).status === "ended");
  });

  await t.test("host drops from the lobby: keeps it if back in time, passes it on if not", async () => {
    const { players, roomId } = await lobby(3);
    players[0].s.disconnect();
    await wait(200);
    assert.equal((await roomOf(roomId)).host, players[0].id);
    const back = open(players[0].id, "back");
    back.s.emit("joinRoom", { roomId, player: back.id });
    await until("back", () => back.last.roomJoined);
    assert.equal((await roomOf(roomId)).host, back.id);
    // Gone too, so skipped when the host's time runs out.
    players[1].s.disconnect();
    await wait(100);
    startWaitingGracePeriod(io, roomId, back.id, 0.3);
    back.s.disconnect();
    await hostIs(players[2], [players[2]]);
    assert.ok(!players[2].log.includes("roomClosed"));
    assert.ok(!seats(await roomOf(roomId)).includes(back.id));
  });

  await t.test("host leaves the results: the next player can offer the rematch", async () => {
    const { players, host, roomId } = await game(6);
    await gameOver(roomId);
    host.s.emit("home", host.id);
    await hostIs(players[1], players.slice(1));
    await rematch(players[1], roomId);
    for (const p of players.slice(2)) p.s.emit("rematchAccept", { roomId });
    await until("five in", async () => (await roomOf(roomId)).rematchAccepted.length === 5);
    players[1].s.emit("rematchBegin", { roomId });
    await until("walking", async () => (await roomOf(roomId)).gamePhase === "walk");
    assert.ok(!seats(await roomOf(roomId)).includes(host.id));
  });

  await t.test("host leaves during the rematch offer: someone who accepted takes over", async () => {
    const { players, host, roomId } = await game(7);
    await gameOver(roomId);
    await rematch(host, roomId);
    players[3].s.emit("rematchAccept", { roomId });
    await until("accepted", async () => (await roomOf(roomId)).rematchAccepted.length === 2);
    host.s.emit("home", host.id);
    await hostIs(players[3], players.slice(1));
    let r = await roomOf(roomId);
    assert.deepEqual(r.rematchAccepted, [players[3].id]);
    assert.equal(r.gamePhase, "rematch");
    // Nobody else accepted: the next one is counted in, or the game would start without its host.
    players[3].s.emit("home", players[3].id);
    await hostIs(players[1], players.slice(4));
    r = await roomOf(roomId);
    assert.deepEqual(r.rematchAccepted, [players[1].id]);
  });

  await t.test("host drops on the results and doesn't return", async () => {
    const { players, host, roomId } = await game(5);
    await gameOver(roomId);
    startGracePeriod(io, roomId, host.id, 0.3);
    host.s.disconnect();
    await hostIs(players[1], players.slice(1));
    assert.equal((await roomOf(roomId)).status, "playing");
  });

  await t.test("host left mid-game: replaced when the game ends, not before", async () => {
    const { players, host, roomId } = await game(9);
    host.s.emit("home", host.id);
    await wait(200);
    let r = await roomOf(roomId);
    if (r.gamePhase !== "gameOver") {
      assert.equal(r.host, host.id);
      await gameOver(roomId);
    }
    await hostIs(players[1], players.slice(1));
    // The results reach the app before the new host does.
    assert.ok(players[1].log.indexOf("gameOver") < players[1].log.indexOf("hostMigrated"));
    await rematch(players[1], roomId);
  });

  await t.test("a player someone here has blocked is passed over as host", async () => {
    const { players, roomId } = await lobby(4);
    await Friendship.create({ requester: players[1].id, recipient: players[3].id, status: "blocked" });
    players[0].s.emit("home", players[0].id);
    await hostIs(players[2], players.slice(1));
  });

  await t.test("many taps at once make one room and never overfill it", async () => {
    const { players, roomId } = await game(12);
    const ws = await people(14);
    for (const w of ws) await watch(w, roomId);
    await gameOver(roomId);
    const all = [...ws, ...players.slice(1, 5)];
    const answers = await Promise.all(all.map((c) => ask(c, "secondRoomJoin", roomId)));
    await until("settled", () => all.filter((c) => c.last.roomJoined?.roomId !== roomId && c.last.secondRoomMoved).length >= 12);
    await wait(300);
    const ids = new Set(all.map((c) => c.last.secondRoomMoved?.room.roomId).filter(Boolean));
    for (const id of ids) {
      const r = await roomOf(id);
      assert.ok(r.players.length <= 12 && r.players.length >= 5, `${r.players.length} in ${id}`);
      assert.equal(new Set(seats(r)).size, r.players.length);
    }
    const seated = await Room.find({ roomId: { $in: [...ids] } }).lean();
    const everywhere = seated.flatMap(seats);
    assert.equal(new Set(everywhere).size, everywhere.length, "nobody sits in two rooms");
    assert.ok(answers.filter((a) => a.ok).length >= 12);
  });

  await t.test("classic rooms: past 20, and the group waits through role setup", async () => {
    const { host, players, roomId } = await game(20, "classic");
    const ws = await people(2);
    for (const w of ws) await watch(w, roomId);
    await state(ws[0], (s) => s.offered);
    await ask(ws[0], "secondRoomJoin", roomId);
    await gameOver(roomId);
    await rematch(host, roomId);
    for (const p of players.slice(1, 8)) p.s.emit("rematchAccept", { roomId });
    await until("accepted", async () => (await roomOf(roomId)).rematchAccepted.length === 8);
    endPhaseNow(io, roomId);
    await until("role setup", async () => (await roomOf(roomId)).gamePhase === "roleSetup");
    // 8 + 2 watchers fit now, so the offer is off.
    for (const p of players.slice(8)) p.s.emit("home", p.id);
    await state(ws[0], (s) => !s.offered);
  });

  await t.test("a restart keeps the line and the dead players' seats", async () => {
    const { players, host, roomId } = await game(12);
    const ws = await people(2);
    for (const w of ws) await watch(w, roomId);
    await ask(ws[0], "secondRoomJoin", roomId);
    await Room.updateOne({ roomId }, { "players.3.status": "dead" });
    await gameOver(roomId);
    io.shuttingDown = true;
    for (const c of [...players, ...ws]) c.s.disconnect();
    await wait(200);
    io.shuttingDown = false;
    await recoverActiveRooms(io);
    const h = open(host.id, "host");
    h.s.emit("joinRoom", { roomId, player: h.id });
    await until("host back", () => h.last.gameReconnected);
    const w = open(ws[0].id, "w");
    await watch(w, roomId);
    await state(w, (s) => s.ids[0] === w.id);
    await rematch(h, roomId);
    w.s.emit("rematchJoin", { roomId });
    await until("queued", async () => (await roomOf(roomId)).rematchQueue.includes(w.id));
    assert.equal(seats(await roomOf(roomId))[3], players[3].id);
  });

  assert.equal(errors.mock.callCount(), 0, "no server errors");
  void log;
});
