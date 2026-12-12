const express = require("express");
const router = express.Router();
const { requireUser } = require("../middleware/userAuth");
const referralController = require("../controllers/referral.controller");

router.get("/me/:userId", requireUser(), referralController.getMine);
router.post("/apply", requireUser(), referralController.apply);

module.exports = router;
