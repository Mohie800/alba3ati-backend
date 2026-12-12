const express = require("express");
const router = express.Router();
const roomController = require("../controllers/room.controller");
const Room = require("../models/room.model");

// POST /api/auth/register
router.get("/", async (req, res) => {
  try {
    // ?hella=1: sent by builds that can play الحلة.
    const rooms = await roomController.getActiveRooms({ hella: req.query.hella === "1" });
    return res.json(rooms);
  } catch (error) {
    return res.status(404).json({ error });
  }
});

// Join-by-code asks the mode before joining, to warn about the other mode.
router.get("/:roomId", async (req, res) => {
  try {
    const room = await Room.findOne(
      { roomId: String(req.params.roomId).toLowerCase(), status: { $ne: "ended" } },
      "roomId mode status",
    ).lean();
    if (!room) return res.status(404).json({ error: "not_found" });
    return res.json({ roomId: room.roomId, mode: room.mode, status: room.status });
  } catch (error) {
    return res.status(500).json({ error: "error" });
  }
});

module.exports = router;
