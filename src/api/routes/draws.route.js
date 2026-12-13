const express = require("express");
const router = express.Router();
const { requireUser } = require("../middleware/userAuth");
const draws = require("../controllers/draws.controller");

router.get("/state/:userId", requireUser(), draws.getState);
router.get("/history/:userId", requireUser(), draws.getHistory);
router.post("/draw", requireUser(), draws.draw);
router.post("/gift", requireUser(), draws.claimGift);
router.post("/scrap-shop/buy", requireUser(), draws.buyScrapCard);

module.exports = router;
