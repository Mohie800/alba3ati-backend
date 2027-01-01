const config = require("../../../config/config");
const Room = require("../../models/room.model");
const { roomEvents } = require("../../models/room.model");
const User = require("../../models/user.model");
const { withRoomLock } = require("../roomLock");
const { PLAYER_POPULATE } = require("../roomUtils");
const { issueTicket, consumeTicket } = require("./ticket.game");
const { getSim, dropSimIfEmpty, dropSim } = require("./sim.game");
const phases = require("./phases.game");
const { currentPackVersion } = require("./level.game");
const readiness = require("./readiness.game");
const actions = require("./actions.game");
const { HELLA_MAX_PLAYERS } = require("../../../utils/constants");
const { saveClientLog } = require("../../controllers/clientLog.controller");

const NSP = "/hella";

// Builds that know الحلة say so in the main socket's auth; older ones would crash on its phases.
const hellaCapable = (socket) => String(socket.handshake?.auth?.hella || "") === "1";

function initHella(io) {
  if (!config.hellaEnabled) return;
  const nsp = io.of(NSP);
  const emitterFor = (roomId) => ({ toRoom: (event, data) => nsp.to(roomId).emit(event, data) });
  phases.setSimFactory((roomId) => getSim(roomId, emitterFor));
  roomEvents.on("statusChanged", (roomId, status) => {
    if (status === "ended") {
      dropSim(roomId);
      readiness.clear(roomId);
    }
  });

  nsp.use((socket, next) => {
    const auth = socket.handshake.auth || {};
    let who = consumeTicket(auth.ticket);
    // Local load tests only: bots join a room without a main-socket seat.
    if (!who && config.hellaDevBots && auth.devBot && auth.roomId) {
      who = { userId: `bot-${auth.devBot}`, roomId: String(auth.roomId), name: String(auth.name || "bot") };
    }
    if (!who) return next(new Error("BAD_TICKET"));
    socket.data.hella = who;
    next();
  });

  nsp.on("connection", async (socket) => {
    const who = socket.data.hella;
    const sim = getSim(who.roomId, emitterFor);
    try {
      await phases.ensureMatch(sim, who.roomId);
    } catch (err) {
      console.error("[hella] ensureMatch failed:", err);
    }
    if (!socket.connected) return;
    socket.join(who.roomId);
    if (!sim.join(socket, who)) {
      socket.emit("rejected", { reason: "not_in_match" });
      socket.disconnect(true);
      return;
    }

    socket.on("input", (msg) => sim.input(socket, msg));
    socket.on("disconnect", () => {
      sim.leave(socket);
      dropSimIfEmpty(who.roomId);
    });
    if (who.spectator) return;
    const on = (event, fn) =>
      socket.on(event, (msg, ack) => {
        Promise.resolve(fn(io, sim, who, msg, ack)).catch((err) =>
          console.error(`[hella] ${event} failed:`, err),
        );
      });
    on("kill", actions.kill);
    on("report", actions.report);
    on("drum", actions.drum);
    on("shield", actions.shield);
    on("lamp", actions.lamp);
    on("choreStart", actions.choreStart);
    on("choreDone", actions.choreDone);
  });
}

// Client-reported strings go to the log: keep them short and printable.
const clip = (v, n = 40) => (typeof v === "string" ? v.replace(/[^\w.:\- ]/g, "").slice(0, n) : undefined);
const num = (v) => (Number.isFinite(v) ? Math.round(v * 100) / 100 : undefined);
const LOG_EVERY_MS = 20000;

/** At most one line per socket and kind every LOG_EVERY_MS: a stuck client retries every few seconds. */
function logOnce(socket, kind, line) {
  const now = Date.now();
  socket.hellaLogAt = socket.hellaLogAt || {};
  if (now - (socket.hellaLogAt[kind] || 0) < LOG_EVERY_MS) return false;
  socket.hellaLogAt[kind] = now;
  console.warn(line);
  return true;
}

/** Main-namespace handlers: /hella tickets, pack readiness, and the host picking the mode. */
function registerMainHandlers(io, socket) {
  // A client's village didn't load: which step, and which app build (no ack, old servers ignore it).
  socket.on("hellaStuck", (arg) => {
    const a = arg && typeof arg === "object" ? arg : {};
    const info = {
      user: socket.playerId || null,
      room: socket.gameRoomId || null,
      step: clip(a.step, 24),
      update: clip(a.update),
      app: clip(a.app, 12),
      n: num(a.n),
      load: num(a.load),
      net: clip(a.net, 12),
      pack: clip(a.pack, 12),
      ticket: clip(a.ticket, 16),
      diag: clip(a.diag, 220),
    };
    if (!logOnce(socket, `stuck:${info.step}`, `[hella] stuck ${JSON.stringify(info)}`)) return;
    // Timing reports ("ready", "first_beat") stay in the log only; real stalls go to the admin's client errors.
    if (["ready", "first_beat"].includes(info.step)) return;
    saveClientLog(
      {
        kind: "hella_stuck",
        key: info.step,
        message: `hella load stuck: ${info.step}`,
        roomId: info.room,
        mode: "hella",
        app: info.app,
        update: info.update,
        data: { n: info.n, load: info.load, net: info.net, pack: info.pack, ticket: info.ticket, diag: info.diag },
        at: new Date().toISOString(),
      },
      info.user,
    );
  });

  // A lobby that just opened asks who is ready.
  socket.on("hellaReadyGet", () => {
    if (!config.hellaEnabled || !socket.gameRoomId || !socket.playerId) return;
    socket.emit("hellaReadyState", readiness.snapshot(socket.gameRoomId));
  });

  // The client finished downloading (and verifying) a content pack.
  socket.on("hellaReady", (arg, ack) => {
    const reply = typeof ack === "function" ? ack : () => {};
    const roomId = socket.gameRoomId;
    if (!config.hellaEnabled || !roomId || !socket.playerId) return reply({ ok: false, reason: "not_seated" });
    const current = currentPackVersion();
    if (Number(arg && arg.packVersion) !== current) return reply({ ok: false, reason: "stale", packVersion: current });
    readiness.set(roomId, socket.playerId, current);
    readiness.broadcast(io, roomId);
    reply({ ok: true });
  });

  socket.on("hellaTicket", async (_arg, ack) => {
    if (typeof ack !== "function") return;
    if (!config.hellaEnabled) return ack({ ok: false, reason: "disabled" });
    if (!socket.gameRoomId || !socket.playerId) {
      logOnce(socket, "ticket", `[hellaTicket] refused not_seated user=${socket.playerId || "-"}`);
      return ack({ ok: false, reason: "not_seated" });
    }
    try {
      const user = await User.findById(socket.playerId).select("name").lean();
      const ticket = issueTicket({
        userId: socket.playerId,
        roomId: socket.gameRoomId,
        name: user?.name || "",
        // Spectators walk the village as ghosts with no actions.
        ...(socket.isSpectator && { spectator: true }),
      });
      ack({ ok: true, ticket, roomId: socket.gameRoomId, userId: socket.playerId });
    } catch (err) {
      console.error("[hellaTicket] error:", err);
      ack({ ok: false, reason: "error" });
    }
  });

  socket.on("hellaSetMode", (arg, ack) => {
    const reply = typeof ack === "function" ? ack : () => {};
    const mode = arg && arg.mode;
    const roomId = socket.gameRoomId;
    if (!config.hellaEnabled) return reply({ ok: false, reason: "disabled" });
    if (!roomId || !["classic", "hella"].includes(mode)) return reply({ ok: false, reason: "invalid" });
    return withRoomLock(roomId, async () => {
      const room = await Room.findOne({ roomId });
      if (!room || room.status !== "waiting" || room.host !== socket.playerId) {
        return reply({ ok: false, reason: "not_allowed" });
      }
      if (room.modeLocked) return reply({ ok: false, reason: "locked" });
      if (mode === "hella") {
        if (room.players.length > HELLA_MAX_PLAYERS) return reply({ ok: false, reason: "too_many" });
        // Single-process server: the main namespace's sockets are all local.
        for (const s of io.of("/").sockets.values()) {
          if (s.gameRoomId === roomId && !s.isSpectator && !hellaCapable(s)) {
            return reply({ ok: false, reason: "old_app" });
          }
        }
      }
      room.mode = mode;
      await room.save();
      await room.populate(PLAYER_POPULATE);
      io.to(roomId).emit("roomUpdated", { room });
      if (mode === "hella") readiness.modeSet(roomId);
      readiness.broadcast(io, roomId);
      reply({ ok: true });
    }).catch((err) => {
      console.error("[hellaSetMode] error:", err);
      reply({ ok: false, reason: "error" });
    });
  });
}

module.exports = { initHella, registerMainHandlers, hellaCapable, NSP };
