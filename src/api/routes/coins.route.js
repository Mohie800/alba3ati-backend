const express = require("express");
const router = express.Router();
const { requireUser } = require("../middleware/userAuth");
const coinsController = require("../controllers/coins.controller");

router.get("/balance/:userId", requireUser(), coinsController.getBalance);
router.get("/history/:userId", requireUser(), coinsController.getHistory);
router.post("/ad-reward", requireUser(), coinsController.claimAdReward);
// Called by Google, not the app: trusted by its signature.
router.get("/admob-ssv", coinsController.admobSsv);

module.exports = router;
