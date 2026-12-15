const express = require("express");
const router = express.Router();
const { requireUser } = require("../middleware/userAuth");
const shopController = require("../controllers/shop.controller");

router.get("/items", shopController.getItems);
router.get("/owned/:userId", requireUser(), shopController.getOwned);
router.post("/purchase", requireUser(), shopController.purchase);
router.patch("/equip/:userId", requireUser(), shopController.equip);
router.patch("/equip-name-color/:userId", requireUser(), shopController.equipNameColor);
router.patch(
  "/equip-profile-picture/:userId",
  requireUser(),
  shopController.equipProfilePicture,
);
router.patch("/equip-hella/:userId", requireUser(), shopController.equipHella);

module.exports = router;
