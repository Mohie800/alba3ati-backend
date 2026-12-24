const Room = require("../models/room.model");
const { getSeatedCount } = require("./roomMembership");

const STALE_MS = 5 * 60 * 1000;

// Ends rooms that have been empty for 5 minutes. Rooms whose saved count says someone is there
// but nobody is get their count reset, so the next pass ends them.
const cleanStaleRooms = async (io, now = Date.now()) => {
  const quiet = {
    status: { $in: ["waiting", "playing"] },
    updatedAt: { $lt: new Date(now - STALE_MS) },
  };
  const ended = await Room.updateMany({ ...quiet, activePlayers: 0 }, { $set: { status: "ended" } });

  const counted = await Room.find({ ...quiet, activePlayers: { $gt: 0 } }, "roomId").lean();
  let reset = 0;
  for (const { roomId } of counted) {
    if (getSeatedCount(io, roomId) > 0) continue;
    await Room.updateOne({ roomId }, { $set: { activePlayers: 0 } });
    reset++;
  }
  return { ended: ended.modifiedCount, reset };
};

module.exports = { cleanStaleRooms };
