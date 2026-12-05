#!/usr/bin/env node
// Local load test for الحلة: bots join a room's /hella sim and wander.
// Needs the server started with HELLA_DEV_BOTS=1 (never works in production).
//   node scripts/hella-bots.js <roomId> [count=8] [url=http://localhost:3009]
const { io } = require("socket.io-client");
const H = require("../src/api/game/hella/shared");

const [roomId, countArg, urlArg] = process.argv.slice(2);
if (!roomId) {
  console.error("usage: node scripts/hella-bots.js <roomId> [count] [url]");
  process.exit(1);
}
const COUNT = Number(countArg) || 8;
const URL = urlArg || "http://localhost:3009";
const NAMES = ["أحمد", "فاطمة", "عثمان", "مريم", "الطيب", "آمنة", "حسن", "نفيسة", "بابكر", "سارة", "عوض", "زينب", "هاشم", "ست النفور"];
const { solid } = H.placeholderLevel();

let snaps = 0;
let corrections = 0;

function startBot(n) {
  const socket = io(`${URL}/hella`, {
    transports: ["websocket"],
    auth: { devBot: n, roomId, name: NAMES[(n - 1) % NAMES.length] },
  });
  const me = { x: 0, y: 0, seq: 0, dir: 0, turnAt: 0, ready: false };

  socket.on("connect_error", (e) => console.error(`bot ${n}: ${e.message}`));
  socket.on("welcome", (w) => {
    Object.assign(me, { x: w.x, y: w.y, ready: true });
  });
  socket.on("snap", () => snaps++);
  socket.on("correct", (c) => {
    corrections++;
    me.x = c.x;
    me.y = c.y;
  });

  setInterval(() => {
    if (!me.ready) return;
    const now = Date.now();
    if (now > me.turnAt) {
      me.dir = Math.random() < 0.2 ? null : Math.random() * Math.PI * 2;
      me.turnAt = now + 1000 + Math.random() * 3000;
    }
    if (me.dir === null) return;
    const step = (H.SPEED * H.TICK_MS) / 1000 * 0.9;
    const nx = Math.round(me.x + Math.cos(me.dir) * step);
    const ny = Math.round(me.y + Math.sin(me.dir) * step);
    if (!H.canStand(solid, nx, ny) || !H.pathClear(solid, me.x, me.y, nx, ny)) {
      me.turnAt = 0;
      return;
    }
    me.x = nx;
    me.y = ny;
    socket.emit("input", { x: nx, y: ny, seq: ++me.seq });
  }, H.TICK_MS);
}

for (let n = 1; n <= COUNT; n++) startBot(n);
setInterval(() => {
  console.log(`[bots] ${COUNT} bots · snapshots/s ${snaps / 5} · corrections ${corrections}`);
  snaps = 0;
}, 5000);
