const express = require("express");
const router = express.Router();
const { requireUser } = require("../middleware/userAuth");
const notificationController = require("../controllers/notification.controller");

router.get(
  "/preferences/:userId/public-rooms",
  requireUser(),
  notificationController.getPublicRoomPreference,
);
router.put(
  "/preferences/:userId/public-rooms",
  requireUser(),
  notificationController.updatePublicRoomPreference,
);

// GET /api/notifications/:userId
router.get("/:userId", requireUser(), notificationController.getUserNotifications);

module.exports = router;
