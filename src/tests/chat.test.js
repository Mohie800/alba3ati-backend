// The chat namespace over real sockets: messages stay in their room, and the server decides who may send.
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("http");
const path = require("path");
const { Server } = require("socket.io");
const { io: connect } = require("socket.io-client");

// In-memory rooms and users, so no Mongo is required.
const rooms = new Map();
const names = { pa: "Amna", pb: "Badr", pm: "Musa", ps: "Sara" };
const query = (v) => Object.assign(Promise.resolve(v), { select: () => query(v), lean: () => query(v) });
const stub = (rel, exports) => {
  const file = require.resolve(path.join(__dirname, "..", rel));
  require.cache[file] = { id: file, filename: file, loaded: true, exports };
};
stub("api/models/room.model", { findOne: ({ roomId }) => query(rooms.get(roomId) || null) });
stub("api/models/user.model", { findById: (id) => query(names[id] ? { name: names[id] } : null) });

const initChat = require("../api/services/chat.service");
const { leaveChat } = initChat;

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const room = (roomId, ids, extra = {}) =>
  rooms.set(roomId, { roomId, status: "playing", gamePhase: "discussion", deadChat: false, players: ids.map((id) => ({ player: id, status: "alive" })), ...extra });

async function setup(t) {
  const server = http.createServer();
  const io = new Server(server);
  initChat(io);
  // A stand-in for the game socket: "seat" is what joining a room does, "leave" runs the room leave path.
  io.on("connection", (s) => {
    s.on("seat", ({ roomId, playerId, spectator }) => Object.assign(s, { gameRoomId: roomId, playerId, isSpectator: !!spectator }));
    s.on("leave", (roomId) => {
      s.gameRoomId = null;
      leaveChat(io, s, roomId);
    });
  });
  await new Promise((r) => server.listen(0, r));
  const url = `http://localhost:${server.address().port}`;
  const clients = [];
  t.after(() => {
    for (const c of clients) c.disconnect();
    io.close();
  });
  // Main and chat sockets on one connection, as the app opens them.
  const player = (playerId) => {
    const main = connect(url, { transports: ["websocket"], forceNew: true });
    const chat = main.io.socket("/chat");
    chat.connect();
    const got = [];
    chat.on("newMessage", (m) => got.push(`${m.room}:${m.sender}:${m.message}`));
    clients.push(main, chat);
    return {
      main,
      got,
      enter: (roomId, spectator = false) => {
        main.emit("seat", { roomId, playerId, spectator });
        chat.emit("joinRoom", { room: roomId, isSpectator: spectator });
      },
      say: (roomId, message, sender = "someone else") => chat.emit("sendMessage", { room: roomId, message, sender }),
    };
  };
  await wait(50);
  return { player };
}

test("chat messages stay in their room", async (t) => {
  room("A", ["pa", "pm"]);
  room("B", ["pb", "pm"]);
  const { player } = await setup(t);
  const mover = player("pm");
  const a = player("pa");
  const b = player("pb");
  await wait(300);

  a.enter("A");
  b.enter("B");
  mover.enter("A");
  await wait(100);
  a.say("A", "1");
  await wait(100);
  assert.deepEqual(mover.got, ["A:Amna:1"]);

  // Moves to room B (the app never leaves A's chat): A's messages must stop.
  mover.enter("B");
  await wait(100);
  a.say("A", "2");
  b.say("B", "3");
  await wait(100);
  assert.deepEqual(mover.got, ["A:Amna:1", "B:Badr:3"]);

  // Sending into a room you're not in is dropped.
  mover.say("A", "4");
  await wait(100);
  assert.deepEqual(a.got, ["A:Amna:1", "A:Amna:2"]);

  // Leaving the game room takes the chat out of it, before any new join.
  mover.main.emit("leave", "B");
  await wait(100);
  b.say("B", "5");
  await wait(100);
  assert.deepEqual(mover.got, ["A:Amna:1", "B:Badr:3"]);
  assert.deepEqual(b.got, ["B:Badr:3", "B:Badr:5"]);
});

test("the dead and spectators can't post mid-game, and nobody can post as someone else", async (t) => {
  room("C", ["pa", "pm"]);
  const { player } = await setup(t);
  const alive = player("pa");
  const dead = player("pm");
  const watcher = player("ps");
  await wait(300);
  alive.enter("C");
  dead.enter("C");
  watcher.enter("C", true);
  rooms.get("C").players[1].status = "dead";
  await wait(100);

  alive.say("C", "hi", "Musa"); // the name the app claims is ignored
  dead.say("C", "from the grave");
  watcher.say("C", "watching");
  await wait(150);
  assert.deepEqual(alive.got, ["C:Amna:hi"]);

  // Dead chat on: the dead may talk.
  rooms.get("C").deadChat = true;
  dead.say("C", "allowed now");
  await wait(150);
  assert.deepEqual(alive.got, ["C:Amna:hi", "C:Musa:allowed now"]);

  // Game over: everyone may talk again, spectators still can't.
  Object.assign(rooms.get("C"), { deadChat: false, gamePhase: "gameOver" });
  dead.say("C", "gg");
  watcher.say("C", "gg too");
  await wait(150);
  assert.deepEqual(alive.got, ["C:Amna:hi", "C:Musa:allowed now", "C:Musa:gg"]);
});
