const express = require("express");
const router = express.Router();
const { requireUser } = require("../middleware/userAuth");
const contactController = require("../controllers/contact.controller");

// Public endpoints
router.post("/", requireUser(), contactController.submitContact);
router.post("/landing", contactController.submitLandingContact);
router.get("/responses/:userId", requireUser(), contactController.getMyResponses);

module.exports = router;
