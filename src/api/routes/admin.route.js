const express = require("express");
const rateLimit = require("express-rate-limit");
const router = express.Router();
const adminAuth = require("../middleware/adminAuth");
const adminController = require("../controllers/admin.controller");
const statsController = require("../controllers/stats.controller");
const contactController = require("../controllers/contact.controller");
const banController = require("../controllers/ban.controller");
const reportController = require("../controllers/report.controller");
const appSettingsController = require("../controllers/appSettings.controller");
const notificationController = require("../controllers/notification.controller");
const adController = require("../controllers/ad.controller");
const dailyStatsController = require("../controllers/dailyStats.controller");
const friendshipAdminController = require("../controllers/friendship.admin.controller");
const shopAdminController = require("../controllers/shop.admin.controller");
const rolesAdminController = require("../controllers/roles.admin.controller");
const livekitAdminController = require("../controllers/livekit.admin.controller");
const referralController = require("../controllers/referral.controller");
const announcementController = require("../controllers/announcement.controller");
const leaderboardController = require("../controllers/leaderboard.controller");
const gameRecordController = require("../controllers/gameRecord.admin.controller");
const savedReplyController = require("../controllers/savedReply.admin.controller");
const upload = require("../middleware/upload");

// Public
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  // Only failed logins count, per IP.
  skipSuccessfulRequests: true,
  message: { success: false, message: "Too many login attempts. Try again in 15 minutes." },
  standardHeaders: true,
  legacyHeaders: false,
});
router.post("/login", loginLimiter, adminController.login);

// Protected
router.get("/profile", adminAuth, adminController.getProfile);
router.get("/stats", adminAuth, statsController.getDashboardStats);
router.get("/players", adminAuth, statsController.getPlayers);
router.get("/online-players", adminAuth, statsController.getOnlinePlayers);
router.get("/top-players-coins", adminAuth, statsController.getTopPlayersByCoins);
router.get("/players/:id", adminAuth, statsController.getPlayerDetail);
router.get("/players/:id/presence", adminAuth, statsController.getPlayerPresence);
router.get("/players/:id/history", adminAuth, statsController.getPlayerHistory);
router.delete("/players/:id", adminAuth, statsController.deletePlayer);
router.patch(
  "/players/:id/frame",
  adminAuth,
  statsController.updatePlayerFrame,
);
router.patch(
  "/players/:id/email",
  adminAuth,
  statsController.updatePlayerEmail,
);
router.get("/games", adminAuth, statsController.getGames);
router.get("/games/:id", adminAuth, statsController.getGameDetail);
router.get("/game-records", adminAuth, gameRecordController.list);
router.get("/game-records/:id", adminAuth, gameRecordController.detail);
router.get("/attention", adminAuth, require("../controllers/attention.admin.controller").get);
router.get("/contacts", adminAuth, contactController.getContacts);
router.get("/contacts/:id", adminAuth, contactController.getContactDetail);
router.put(
  "/contacts/:id/respond",
  adminAuth,
  contactController.respondToContact,
);

router.get("/saved-replies", adminAuth, savedReplyController.list);
router.post("/saved-replies", adminAuth, savedReplyController.create);
router.delete("/saved-replies/:id", adminAuth, savedReplyController.remove);

// Reports
router.get("/client-logs/groups", adminAuth, require("../controllers/clientLog.controller").adminGroups);
router.put("/client-logs/mark", adminAuth, require("../controllers/clientLog.controller").adminMark);
router.get("/client-logs", adminAuth, require("../controllers/clientLog.controller").adminList);
router.get("/reports", adminAuth, reportController.getReports);
router.get("/reports/:id", adminAuth, reportController.getReportDetail);
router.put("/reports/:id/resolve", adminAuth, reportController.resolveReport);

// Bans
router.post("/bans", adminAuth, banController.banDevice);
router.get("/bans", adminAuth, banController.listBans);
router.get("/bans/:deviceId", adminAuth, banController.checkDevice);
router.delete("/bans/:deviceId", adminAuth, banController.unbanDevice);
router.post("/players/:id/ban", adminAuth, banController.banPlayer);
router.delete("/players/:id/ban", adminAuth, banController.unbanPlayer);
router.get("/frozen", adminAuth, banController.listFrozen);
router.put("/frozen", adminAuth, banController.resolveFrozen);

// App Settings
router.get("/app-settings", adminAuth, appSettingsController.getSettings);
router.put("/app-settings", adminAuth, appSettingsController.updateSettings);
router.get("/auth-stats", adminAuth, appSettingsController.getAuthStats);
router.get("/ad-ssv-stats", adminAuth, require("../controllers/coins.controller").adSsvStats);

// Notifications
router.post(
  "/notifications/send",
  adminAuth,
  notificationController.sendNotification,
);
router.post(
  "/notifications/audience-count",
  adminAuth,
  notificationController.getAudienceCount,
);
router.get(
  "/notifications",
  adminAuth,
  notificationController.getNotifications,
);

// Ads
router.post(
  "/ads",
  adminAuth,
  upload.adImage.single("image"),
  adController.createAd,
);
router.get("/ads", adminAuth, adController.getAds);
router.put(
  "/ads/:id",
  adminAuth,
  upload.adImage.single("image"),
  adController.updateAd,
);
router.delete("/ads/:id", adminAuth, adController.deleteAd);

// Daily Stats / Analytics
router.get("/daily-stats", adminAuth, dailyStatsController.getDailyStats);
router.get("/analytics/growth", adminAuth, require("../controllers/analytics.controller").getGrowth);
router.get("/coin-stats", adminAuth, statsController.getCoinStats);
router.get(
  "/coin-transactions",
  adminAuth,
  statsController.getCoinTransactions,
);

// Friendships (admin)
router.get(
  "/players/:id/friends",
  adminAuth,
  friendshipAdminController.getPlayerFriends,
);
router.delete(
  "/friendships/:id",
  adminAuth,
  friendshipAdminController.removeFriendship,
);
router.get(
  "/friendship-stats",
  adminAuth,
  friendshipAdminController.getFriendshipStats,
);

// Shop Items (admin) — profilePicture items send multipart/form-data with an
// "image" file; frame/nameColor items send JSON (multer passes those through).
router.get("/shop-items", adminAuth, shopAdminController.getShopItems);
router.post(
  "/shop-items",
  adminAuth,
  upload.shopItemImage.single("image"),
  shopAdminController.createShopItem,
);
router.put(
  "/shop-items/:id",
  adminAuth,
  upload.shopItemImage.single("image"),
  shopAdminController.updateShopItem,
);
router.delete("/shop-items/:id", adminAuth, shopAdminController.deleteShopItem);

// Roles (admin) — lock/price configuration for game roles
router.get("/roles", adminAuth, rolesAdminController.getRoles);
router.put("/roles/:roleId", adminAuth, rolesAdminController.updateRole);

// Announcements (admin) — multipart with an optional "image" file
router.get("/announcements", adminAuth, announcementController.list);
router.post(
  "/announcements",
  adminAuth,
  upload.announcementImage.single("image"),
  announcementController.create,
);
router.put(
  "/announcements/:id",
  adminAuth,
  upload.announcementImage.single("image"),
  announcementController.update,
);
router.delete("/announcements/:id", adminAuth, announcementController.remove);

// Referrals (admin)
router.get("/referrals", adminAuth, referralController.adminList);

// Weekly leaderboard (admin)
router.get("/weekly-leaderboard", adminAuth, leaderboardController.adminWeekly);
router.get("/suspicious-games", adminAuth, require("../controllers/farming.controller").adminSuspicious);
router.put("/suspicious-games/review", adminAuth, require("../controllers/farming.controller").adminReview);

// Player Coins (admin)
router.get("/players/:id/coins", adminAuth, shopAdminController.getPlayerCoins);
router.post(
  "/players/:id/adjust-coins",
  adminAuth,
  shopAdminController.adjustPlayerCoins,
);

// Store draws (admin)
const drawsAdminController = require("../controllers/draws.admin.controller");
router.get("/players/:id/draws", adminAuth, drawsAdminController.getPlayerDraws);
router.post("/players/:id/draw-cards", adminAuth, drawsAdminController.grantCards);
router.get("/draw-stats", adminAuth, drawsAdminController.getDrawStats);

// Player Name History (admin)
router.get(
  "/players/:id/name-history",
  adminAuth,
  statsController.getPlayerNameHistory,
);

// Voice Monitor (admin) — live LiveKit rooms + listen-only moderator tokens
router.get("/voice/rooms", adminAuth, livekitAdminController.getActiveRooms);
router.get("/voice/token", adminAuth, livekitAdminController.getVoiceToken);

module.exports = router;
