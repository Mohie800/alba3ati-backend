const express = require("express");
const http = require("http");
const config = require("./config/config");
const expressLoader = require("./loaders/express");
const mongooseLoader = require("./loaders/mongoose");
const socketioLoader = require("./loaders/socket.io");
const { recoverActiveRooms } = require("./api/game/recovery.game");
const { waitForIdle } = require("./api/game/roomLock");
const { startWeeklyPayouts } = require("./api/services/weeklyLeaderboard.service");
const { startPetPromo } = require("./api/services/petPromo.service");

const startServer = async () => {
  const app = express();
  const server = http.createServer(app);

  // Loaders
  expressLoader(app);
  await mongooseLoader();
  const io = socketioLoader(server);
  app.set("io", io);

  // Routes
  app.use("/api", require("./api/routes"));

  // Local testing: POST /dev/end-phase/<roomId> ends the running phase now. Needs DEV_END_PHASE=1; never in production.
  if (process.env.NODE_ENV !== "production" && process.env.DEV_END_PHASE === "1") {
    app.post("/dev/end-phase/:roomId", (req, res) => {
      const phase = require("./api/game/timer.game").endPhaseNow(io, req.params.roomId);
      res.json({ ok: !!phase, phase });
    });
    // POST /dev/game-over/<roomId>?win=1|2 ends the match now (default: villagers win).
    app.post("/dev/game-over/:roomId", async (req, res) => {
      const Room = require("./api/models/room.model");
      const { PLAYER_POPULATE } = require("./api/game/roomUtils");
      const ended = await require("./api/game/roomLock").withRoomLock(req.params.roomId, async () => {
        const room = await Room.findOne({ roomId: req.params.roomId }).populate(PLAYER_POPULATE);
        if (!room || room.status !== "playing" || ["lobby", "gameOver", "rematch"].includes(room.gamePhase)) return false;
        await require("./api/game/results.game").finishGame(io, room, String(req.query.win || "2"));
        return true;
      });
      res.json({ ok: ended });
    });
    // POST /dev/rematch/<roomId> offers a rematch as the host would.
    app.post("/dev/rematch/:roomId", async (req, res) => {
      const room = await require("./api/models/room.model").findOne({ roomId: req.params.roomId });
      if (!room) return res.json({ ok: false });
      const host = { gameRoomId: room.roomId, playerId: room.host, emit() {} };
      await require("./api/game/rematch.game").startRematch(io, host, { roomId: room.roomId });
      res.json({ ok: true });
    });
  }

  // Error handling middleware
  app.use((err, req, res, next) => {
    console.error(err.stack);
    res.status(500).json({ success: false, message: "Internal Server Error" });
  });

  // Resume games from the previous run before anyone can reconnect.
  try {
    await recoverActiveRooms(io);
  } catch (err) {
    console.error("[Recovery] failed:", err);
  }

  // Production is only reached through nginx, so blocked addresses can't go around it.
  server.listen(config.port, config.host, () => {
    console.log(`Server running on port ${config.port}`);
  });

  startWeeklyPayouts();
  startPetPromo();

  // PM2 stop/restart: let in-flight room updates finish, then exit without
  // running leave logic, so the next start resumes every game.
  let stopping = false;
  const shutdown = async (signal) => {
    if (stopping) return;
    stopping = true;
    io.shuttingDown = true;
    console.log(`[Shutdown] ${signal}: draining room work`);
    await waitForIdle(1200);
    process.exit(0);
  };
  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
};

startServer();
