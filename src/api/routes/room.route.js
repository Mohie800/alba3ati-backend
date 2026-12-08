const express = require("express");
const router = express.Router();
const roomController = require("../controllers/room.controller");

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

module.exports = router;
