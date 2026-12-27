const { RoomServiceClient } = require("livekit-server-sdk");
const config = require("../../config/config");
const Room = require("../models/room.model");

const ROOM_PREFIX = "alba3ati-";
const MONITOR_PREFIX = "admin-monitor-";
const ENDED_FOR_MS = 60 * 1000;

const findEndedRoomIds = async (roomIds, before) => {
  const rooms = await Room.find(
    { roomId: { $in: roomIds }, status: "ended", updatedAt: { $lt: before } },
    "roomId",
  ).lean();
  return rooms.map((r) => r.roomId);
};

// Takes players out of the voice of ended rooms. Rooms missing from the database are left
// alone: another backend may share this LiveKit server.
const sweepEndedVoice = async ({ svc, findEnded = findEndedRoomIds, now = Date.now() } = {}) => {
  if (!svc) {
    if (!config.livekitApiKey || !config.livekitApiSecret) return [];
    svc = new RoomServiceClient(config.livekitUrl, config.livekitApiKey, config.livekitApiSecret);
  }
  const roomIds = (await svc.listRooms())
    .filter((r) => r.name.startsWith(ROOM_PREFIX))
    .map((r) => r.name.slice(ROOM_PREFIX.length));
  if (!roomIds.length) return [];

  const removed = [];
  for (const roomId of await findEnded(roomIds, new Date(now - ENDED_FOR_MS))) {
    const name = ROOM_PREFIX + roomId;
    try {
      for (const p of await svc.listParticipants(name)) {
        if (p.identity.startsWith(MONITOR_PREFIX)) continue;
        await svc.removeParticipant(name, p.identity);
        removed.push({ roomId, userId: p.identity });
      }
    } catch (err) {
      // The room or player can disappear between the calls.
      console.log(`[VoiceSweep] ${roomId}: ${err.message}`);
    }
  }
  return removed;
};

module.exports = { sweepEndedVoice };
