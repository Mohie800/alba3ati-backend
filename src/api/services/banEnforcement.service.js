const User = require("../models/user.model");
const Room = require("../models/room.model");
const { withRoomLock } = require("../game/roomLock");
const { escapeRegex } = require("../../utils/listQuery");

const normalize = (id) => (typeof id === "string" ? id.trim().toLowerCase() : "");
const deviceOf = (socket) => normalize(socket.handshake.auth?.deviceId);

// Mid-game only: a finished game keeps its result. Set even for the dead, who'd still be paid otherwise.
async function forfeit(userId) {
  const rooms = await Room.find({ status: "playing", "players.player": userId }, "roomId").lean();
  for (const { roomId } of rooms) {
    await withRoomLock(roomId, () =>
      Room.updateOne(
        {
          roomId,
          status: "playing",
          gamePhase: { $nin: ["gameOver", "rematch"] },
          "players.player": userId,
        },
        { $set: { "players.$.leftMidGame": true } },
      ),
    );
  }
}

async function drop(io, userIds, sockets) {
  const { removeUserFromActiveRooms } = require("../controllers/room.controller");
  for (const userId of userIds) {
    await forfeit(userId);
    await removeUserFromActiveRooms(io, userId);
  }
  for (const s of io.of("/hella").sockets.values()) {
    if (userIds.has(String(s.data.hella?.userId))) s.disconnect(true);
  }
  // Not socket.disconnect(): that tells the app to stay away, so it would never see the ban.
  for (const s of sockets) s.conn.close();
}

// Takes everyone on a just-banned device out of their game and drops their connection.
async function kickDevice(io, deviceId, expiresAt = null) {
  const id = normalize(deviceId);
  if (!io || !id || (expiresAt && new Date(expiresAt) <= new Date())) return 0;

  const all = [...io.sockets.sockets.values()];
  const users = await User.find({ deviceId: new RegExp(`^\\s*${escapeRegex(id)}\\s*$`, "i") }, "_id").lean();
  // Someone last seen on this device but now playing on another isn't banned there.
  const elsewhere = new Set(
    all.filter((s) => deviceOf(s) && deviceOf(s) !== id).map((s) => s.playerId),
  );
  const mine = new Set(users.map((u) => String(u._id)).filter((u) => !elsewhere.has(u)));
  const sockets = all.filter((s) => deviceOf(s) === id || (!deviceOf(s) && mine.has(s.playerId)));
  for (const s of sockets) if (s.playerId) mine.add(s.playerId);

  await drop(io, mine, sockets);
  return sockets.length;
}

// Takes one account out of its game and drops its connections, whatever phone it is on.
async function kickAccount(io, userId) {
  if (!io) return;
  const id = String(userId);
  const sockets = [...io.sockets.sockets.values()].filter((s) => (s.authUserId || s.playerId) === id);
  await drop(io, new Set([id]), sockets);
}

const kickBanned = (req, deviceId, expiresAt) =>
  kickDevice(req.app.get("io"), deviceId, expiresAt).catch((err) =>
    console.error("[ban] kick failed:", err),
  );

module.exports = { kickDevice, kickAccount, kickBanned };
