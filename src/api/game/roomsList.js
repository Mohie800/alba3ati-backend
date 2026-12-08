const Room = require("../models/room.model");
const config = require("../../config/config");

// Sockets of builds that can play الحلة sit in this socket.io room (joined on connect).
const HELLA_CAPABLE_ROOM = "cap:hella";

// Public rooms list: only what the public-rooms screen renders.
// hella: include الحلة rooms; only for builds that can enter them.
const getActiveRooms = async ({ hella = false } = {}) => {
  const rooms = await Room.find(
    {
      status: { $in: ["waiting", "playing"] },
      isPublic: true,
      isQuickPlay: { $ne: true },
      ...(hella && config.hellaEnabled ? {} : { mode: { $ne: "hella" } }),
    },
    "roomId host status gamePhase mode isPublic isQuickPlay players.player createdAt",
  )
    .populate({
      path: "players.player",
      select: "name frame nameColor equippedProfilePicture",
    })
    .lean();
  for (const room of rooms) {
    room.players = room.players.filter((p) => p.player);
  }
  return rooms;
};

// Coalesces bursts of joins/leaves into at most one broadcast per window.
const BROADCAST_WINDOW_MS = 1000;
let lastBroadcastAt = 0;
let pendingTimer = null;

const broadcastNow = async (io) => {
  lastBroadcastAt = Date.now();
  try {
    const all = await getActiveRooms({ hella: true });
    io.to(HELLA_CAPABLE_ROOM).emit("roomsUpdate", all);
    io.except(HELLA_CAPABLE_ROOM).emit("roomsUpdate", all.filter((r) => r.mode !== "hella"));
  } catch (err) {
    console.error("[roomsUpdate] broadcast failed:", err);
  }
};

const broadcastRoomsUpdate = (io) => {
  if (pendingTimer) return;
  const wait = Math.max(0, lastBroadcastAt + BROADCAST_WINDOW_MS - Date.now());
  pendingTimer = setTimeout(() => {
    pendingTimer = null;
    broadcastNow(io);
  }, wait);
};

module.exports = { getActiveRooms, broadcastRoomsUpdate, HELLA_CAPABLE_ROOM };
