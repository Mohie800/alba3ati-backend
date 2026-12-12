const express = require("express");
const router = express.Router();
const { requireUser } = require("../middleware/userAuth");
const reportController = require("../controllers/report.controller");

// Public endpoints
router.post("/", requireUser([["body", "reporter"]]), reportController.submitReport);

module.exports = router;
