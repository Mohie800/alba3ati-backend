const mongoose = require("mongoose");

const appSettingsSchema = new mongoose.Schema(
  {
    forceUpdate: { type: Boolean, default: false },
    minVersion: { type: String, default: "1.0.0" },
    updateMessage: { type: String, default: "يرجى تحديث التطبيق للاستمرار" },
    playStoreUrl: { type: String, default: "" },
    appStoreUrl: { type: String, default: "" },
    maintenanceMode: { type: Boolean, default: false },
    // When true, every role is free in online games (per-role `locked` kept underneath).
    onlineRolesFree: { type: Boolean, default: true },
    // Player login tokens: off (not checked), soft (checked when sent), enforce (required).
    authMode: { type: String, enum: ["off", "soft", "enforce"], default: "off" },
    maintenanceMessage: {
      type: String,
      default: "اللعبة تحت الصيانة حالياً، يرجى المحاولة لاحقاً",
    },
    // Store draws. enabled: the draw endpoints work; directBuy: the old buy-with-coins shop still sells.
    draws: {
      enabled: { type: Boolean, default: false },
      directBuy: { type: Boolean, default: true },
      starterEndsAt: { type: Date, default: null }, // باقة البداية closes then; null = open
      giftEnabled: { type: Boolean, default: false }, // the 10 welcome cards
    },
    // A pet everyone may use from startsAt to endsAt. pushedFor/clearedFor: the startsAt/endsAt already handled.
    petPromo: {
      itemId: { type: String, default: "pet_goat" },
      startsAt: { type: Date, default: null },
      endsAt: { type: Date, default: null },
      pushedFor: { type: Date, default: null },
      clearedFor: { type: Date, default: null },
    },
    coinRewards: {
      gameComplete: { type: Number, default: 10 },
      gameWin: { type: Number, default: 20 },
      adReward: { type: Number, default: 15 },
      maxAdsPerDay: { type: Number, default: 5 },
      // client: the app's claim pays (today). ssv: only Google's signed callback pays.
      adRewardSource: { type: String, enum: ["client", "ssv"], default: "client" },
    },
    referral: {
      enabled: { type: Boolean, default: true },
      referrerReward: { type: Number, default: 100 },
      refereeReward: { type: Number, default: 100 },
      // 0 = no cap
      maxPerReferrer: { type: Number, default: 0 },
    },
    weeklyLeaderboard: {
      enabled: { type: Boolean, default: true },
      firstReward: { type: Number, default: 500 },
      secondReward: { type: Number, default: 300 },
      thirdReward: { type: Number, default: 150 },
    },
    // Auto push "a game is starting" when a public room fills up
    publicRoomPush: {
      enabled: { type: Boolean, default: true },
      minPlayers: { type: Number, default: 3 },
      cooldownMinutes: { type: Number, default: 60 },
      fromHour: { type: Number, default: 12 }, // Khartoum time
      toHour: { type: Number, default: 24 },
      audience: { type: String, enum: ["all", "new"], default: "all" },
    },
    communityLinks: {
      enabled: { type: Boolean, default: false },
      whatsapp: {
        url: { type: String, default: "" },
        enabled: { type: Boolean, default: false },
      },
      facebook: {
        url: { type: String, default: "" },
        enabled: { type: Boolean, default: false },
      },
      telegram: {
        url: { type: String, default: "" },
        enabled: { type: Boolean, default: false },
      },
      discord: {
        url: { type: String, default: "" },
        enabled: { type: Boolean, default: false },
      },
    },
  },
  { timestamps: true }
);

// In-memory cache for settings (avoids DB hit on every socket event)
let cachedSettings = null;
let cacheTimestamp = 0;
const CACHE_TTL = 30 * 1000; // 30 seconds

// Singleton: only one settings document exists
appSettingsSchema.statics.getSettings = async function () {
  if (cachedSettings && Date.now() - cacheTimestamp < CACHE_TTL) {
    return cachedSettings;
  }
  let settings = await this.findOne();
  if (!settings) {
    settings = await this.create({});
  }
  cachedSettings = settings;
  cacheTimestamp = Date.now();
  return settings;
};

// Clear cache when settings are updated (call from admin routes)
appSettingsSchema.statics.clearCache = function () {
  cachedSettings = null;
  cacheTimestamp = 0;
};

module.exports = mongoose.model("AppSettings", appSettingsSchema);
