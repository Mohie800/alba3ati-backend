const express = require("express");
const router = express.Router();
const { requireUser } = require("../middleware/userAuth");
const rolesController = require("../controllers/roles.controller");

router.get("/", rolesController.getRoles);
router.get("/owned/:userId", requireUser(), rolesController.getOwnedRoles);
router.post("/purchase", requireUser(), rolesController.purchaseRole);

module.exports = router;
