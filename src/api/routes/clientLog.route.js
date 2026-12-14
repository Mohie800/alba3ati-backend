const express = require("express");
const router = express.Router();
const { requireUser } = require("../middleware/userAuth");
const clientLogController = require("../controllers/clientLog.controller");

router.post("/", requireUser([["body", "userId"]]), clientLogController.submit);

module.exports = router;
