const AppSettings = require("../models/appSettings.model");
const ShopItem = require("../models/shopItem.model");
const { activePromo } = require("../services/petPromo.service");
const { MAINTENANCE_BYPASS_USER_IDS } = require("../../utils/constants");

// Public: called by the mobile app on startup
exports.checkUpdate = async (req, res) => {
  try {
    const { version, userId } = req.query;
    const settings = await AppSettings.getSettings();

    const communityLinks = settings.communityLinks || {};

    const maintenanceMode =
      settings.maintenanceMode &&
      !MAINTENANCE_BYPASS_USER_IDS.has(String(userId || ""));

    const response = {
      forceUpdate: false,
      maintenanceMode,
      maintenanceMessage: settings.maintenanceMessage,
      communityLinks,
    };
    const promo = activePromo(settings);
    if (promo) {
      const item = await ShopItem.findOne({ itemId: promo.itemId }).select("-_id name").lean();
      response.petPromo = { ...promo, name: item?.name || "" };
    }

    if (!settings.forceUpdate || !version) {
      return res.json(response);
    }

    const needsUpdate = compareVersions(version, settings.minVersion) < 0;

    return res.json({
      ...response,
      forceUpdate: needsUpdate,
      minVersion: settings.minVersion,
      updateMessage: settings.updateMessage,
      playStoreUrl: settings.playStoreUrl,
      appStoreUrl: settings.appStoreUrl,
    });
  } catch (error) {
    console.error("checkUpdate error:", error);
    // Don't block the app if this fails
    return res.json({ forceUpdate: false });
  }
};

// Admin: get current settings
exports.getSettings = async (req, res) => {
  try {
    const settings = await AppSettings.getSettings();
    return res.json({ data: settings });
  } catch (error) {
    console.error("getSettings error:", error);
    return res.status(500).json({ error: "Failed to fetch settings" });
  }
};

// Admin: how many requests and sockets carry a login token since the server started.
exports.getAuthStats = (req, res) => {
  const { stats } = require("../middleware/userAuth");
  return res.json({ data: stats });
};

// Admin: update settings
exports.updateSettings = async (req, res) => {
  try {
    const {
      forceUpdate,
      minVersion,
      updateMessage,
      playStoreUrl,
      appStoreUrl,
      maintenanceMode,
      maintenanceMessage,
      onlineRolesFree,
      coinRewards,
      draws,
      communityLinks,
      referral,
      weeklyLeaderboard,
      publicRoomPush,
      authMode,
      petPromo,
    } = req.body;
    const settings = await AppSettings.getSettings();

    if (typeof forceUpdate === "boolean") settings.forceUpdate = forceUpdate;
    if (minVersion) settings.minVersion = minVersion;
    if (typeof updateMessage === "string")
      settings.updateMessage = updateMessage;
    if (typeof playStoreUrl === "string") settings.playStoreUrl = playStoreUrl;
    if (typeof appStoreUrl === "string") settings.appStoreUrl = appStoreUrl;
    if (typeof maintenanceMode === "boolean")
      settings.maintenanceMode = maintenanceMode;
    if (typeof maintenanceMessage === "string")
      settings.maintenanceMessage = maintenanceMessage;
    if (typeof onlineRolesFree === "boolean")
      settings.onlineRolesFree = onlineRolesFree;
    if (["off", "soft", "enforce"].includes(authMode)) settings.authMode = authMode;
    if (draws && typeof draws === "object") {
      if (typeof draws.enabled === "boolean") settings.draws.enabled = draws.enabled;
      if (typeof draws.directBuy === "boolean") settings.draws.directBuy = draws.directBuy;
      if (typeof draws.giftEnabled === "boolean") settings.draws.giftEnabled = draws.giftEnabled;
      if (draws.starterEndsAt === null) settings.draws.starterEndsAt = null;
      else if (typeof draws.starterEndsAt === "string" && !isNaN(Date.parse(draws.starterEndsAt)))
        settings.draws.starterEndsAt = new Date(draws.starterEndsAt);
    }
    if (coinRewards && typeof coinRewards === "object") {
      if (typeof coinRewards.gameComplete === "number")
        settings.coinRewards.gameComplete = coinRewards.gameComplete;
      if (typeof coinRewards.gameWin === "number")
        settings.coinRewards.gameWin = coinRewards.gameWin;
      if (typeof coinRewards.adReward === "number")
        settings.coinRewards.adReward = coinRewards.adReward;
      if (typeof coinRewards.maxAdsPerDay === "number")
        settings.coinRewards.maxAdsPerDay = coinRewards.maxAdsPerDay;
      if (["client", "ssv"].includes(coinRewards.adRewardSource))
        settings.coinRewards.adRewardSource = coinRewards.adRewardSource;
    }
    if (referral && typeof referral === "object") {
      if (typeof referral.enabled === "boolean")
        settings.referral.enabled = referral.enabled;
      for (const key of ["referrerReward", "refereeReward", "maxPerReferrer"]) {
        if (typeof referral[key] === "number" && referral[key] >= 0)
          settings.referral[key] = Math.floor(referral[key]);
      }
    }
    if (weeklyLeaderboard && typeof weeklyLeaderboard === "object") {
      if (typeof weeklyLeaderboard.enabled === "boolean")
        settings.weeklyLeaderboard.enabled = weeklyLeaderboard.enabled;
      for (const key of ["firstReward", "secondReward", "thirdReward"]) {
        if (typeof weeklyLeaderboard[key] === "number" && weeklyLeaderboard[key] >= 0)
          settings.weeklyLeaderboard[key] = Math.floor(weeklyLeaderboard[key]);
      }
    }
    if (publicRoomPush && typeof publicRoomPush === "object") {
      const p = publicRoomPush;
      const cfg = settings.publicRoomPush;
      const int = (v, min, max) =>
        typeof v === "number" && Number.isFinite(v) && v >= min && v <= max;
      if (typeof p.enabled === "boolean") cfg.enabled = p.enabled;
      if (int(p.minPlayers, 2, 20)) cfg.minPlayers = Math.floor(p.minPlayers);
      if (int(p.cooldownMinutes, 0, 1440)) cfg.cooldownMinutes = Math.floor(p.cooldownMinutes);
      if (int(p.fromHour, 0, 24)) cfg.fromHour = Math.floor(p.fromHour);
      if (int(p.toHour, 0, 24)) cfg.toHour = Math.floor(p.toHour);
      if (p.audience === "all" || p.audience === "new") cfg.audience = p.audience;
    }
    if (communityLinks && typeof communityLinks === "object") {
      if (typeof communityLinks.enabled === "boolean")
        settings.communityLinks.enabled = communityLinks.enabled;
      for (const platform of ["whatsapp", "facebook", "telegram", "discord"]) {
        if (communityLinks[platform]) {
          if (typeof communityLinks[platform].url === "string")
            settings.communityLinks[platform].url =
              communityLinks[platform].url;
          if (typeof communityLinks[platform].enabled === "boolean")
            settings.communityLinks[platform].enabled =
              communityLinks[platform].enabled;
        }
      }
    }

    if (petPromo && typeof petPromo === "object") {
      const date = (v) => (v === null ? null : typeof v === "string" && !isNaN(Date.parse(v)) ? new Date(v) : undefined);
      const startsAt = date(petPromo.startsAt);
      const endsAt = date(petPromo.endsAt);
      if (typeof petPromo.itemId === "string") {
        const pet = await ShopItem.exists({ itemId: petPromo.itemId, type: "hellaPet" });
        if (!pet) return res.status(400).json({ error: "petPromo.itemId is not a pet" });
        settings.petPromo.itemId = petPromo.itemId;
      }
      if (startsAt !== undefined) settings.petPromo.startsAt = startsAt;
      if (endsAt !== undefined) settings.petPromo.endsAt = endsAt;
      const { startsAt: s0, endsAt: e0 } = settings.petPromo;
      if (!s0 !== !e0 || (s0 && e0 <= s0)) {
        return res.status(400).json({ error: "petPromo needs both times, ending after it starts" });
      }
    }

    await settings.save();
    AppSettings.clearCache();
    return res.json({ data: settings });
  } catch (error) {
    console.error("updateSettings error:", error);
    return res.status(500).json({ error: "Failed to update settings" });
  }
};

// Public: returns community links for landing page / external use
exports.getCommunityLinks = async (req, res) => {
  try {
    const settings = await AppSettings.getSettings();
    return res.json(settings.communityLinks || {});
  } catch (error) {
    console.error("getCommunityLinks error:", error);
    return res.json({ enabled: false });
  }
};

// Compare semver strings: returns -1, 0, or 1
function compareVersions(current, minimum) {
  const cur = current.split(".").map(Number);
  const min = minimum.split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    const a = cur[i] || 0;
    const b = min[i] || 0;
    if (a < b) return -1;
    if (a > b) return 1;
  }
  return 0;
}
