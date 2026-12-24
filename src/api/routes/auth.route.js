const express = require("express");
const rateLimit = require("express-rate-limit");
const router = express.Router();
const { requireUser } = require("../middleware/userAuth");
const authController = require("../controllers/auth.controller");
const notificationController = require("../controllers/notification.controller");

// POST /api/auth/register
router.post("/register", authController.register);

// PUT /api/auth/update-name
router.put("/update-name", requireUser(), authController.updateName);
router.get("/name-change", requireUser(), authController.getNameChange);
router.put("/update-character", requireUser(), authController.updateCharacter);

// GET /api/auth/check-ban?deviceId=xxx
router.get("/check-ban", authController.checkBan);

// DELETE /api/auth/delete-account
router.delete("/delete-account", requireUser(), authController.deleteAccount);

// POST /api/auth/session: a token for an account made before tokens existed
const sessionLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 20,
  // Per account, not per IP: many players share a carrier IP.
  keyGenerator: (req) => (req.body?.userId ? String(req.body.userId) : rateLimit.ipKeyGenerator(req.ip)),
  standardHeaders: true,
  legacyHeaders: false,
});
router.post("/session", sessionLimiter, authController.session);

// POST /api/auth/google-register
router.post("/google-register", authController.googleRegister);

// POST /api/auth/google-login
router.post("/google-login", authController.googleLogin);

// POST /api/auth/link-google
router.post("/link-google", requireUser(), authController.linkGoogle);

// POST /api/auth/apple: signs in, or creates the account the first time
router.post("/apple", authController.appleContinue);

// POST /api/auth/link-apple
router.post("/link-apple", requireUser(undefined, { always: true }), authController.linkApple);

// POST /api/auth/push-token
router.post("/push-token", requireUser(), notificationController.savePushToken);

module.exports = router;
