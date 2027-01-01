const mongoose = require("mongoose");

const userSchema = new mongoose.Schema({
  name: { type: String },
  email: { type: String, unique: true, sparse: true, lowercase: true, trim: true },
  googleId: { type: String, unique: true, sparse: true },
  appleId: { type: String, unique: true, sparse: true, select: false },
  appleRefreshToken: { type: String, select: false }, // only for revoking it on account deletion
  authProvider: { type: String, enum: ["guest", "google", "apple"], default: "guest" },
  profilePicture: { type: String, default: null },
  deviceId: { type: String, default: null },
  // Bumped to sign the player out everywhere; login tokens carry it as `v`.
  tokenVersion: { type: Number, default: 0 },
  frame: { type: String, default: null }, // Avatar frame ID (e.g. "wreath", "wings1")
  nameColor: { type: String, default: null }, // itemId of equipped name color (e.g. "crimson")
  // itemId of the equipped shop profile picture. Distinct from `profilePicture`
  // above, which holds the Google account photo URL for google-auth users.
  equippedProfilePicture: { type: String, default: null },
  hellaCharacter: { type: String, enum: ["man", "woman"], default: "man" }, // who they walk as in الحلة
  hellaColor: { type: Number, default: null }, // the robe colour they last chose
  coins: { type: Number, default: 0 },
  ownedFrames: [{ type: String }],
  ownedNameColors: [{ type: String }],
  ownedProfilePictures: [{ type: String }], // itemIds of profile pictures the user owns
  ownedRoles: [{ type: String }], // roleIds of locked roles the user has unlocked
  ownedHellaItems: [{ type: String }], // itemIds of الحلة cosmetics (every slot)
  // Equipped الحلة cosmetics. Public: other players draw them.
  hellaLoadout: {
    pet: { type: String, default: null },
  },
  // Store draws (plans/store-draws.md). Private: kept out of room payloads.
  draws: {
    cards: {
      standard: { type: Number, default: 0 },
      beginner: { type: Number, default: 0 },
    },
    scrap: { type: Number, default: 0 }, // خردة, from duplicates
    pity: {
      standard: { type: Number, default: 0 },
      beginner: { type: Number, default: 0 },
    },
    rarePity: {
      standard: { type: Number, default: 0 },
      beginner: { type: Number, default: 0 },
    },
    beginnerLeft: { type: Number, default: 20 }, // old 20-draw starter limit; beginnerDone replaces it
    beginnerDone: { type: Number }, // starter draws made; unset = 20 - beginnerLeft
    firstCoinUsed: { type: Boolean, default: false }, // had the starter's first-draw coin price
    featuredGiven: { type: Boolean, default: false },
    giftClaimed: { type: Boolean, default: false }, // the first gift (10 permanent cards), retired
    starterGiftClaimed: { type: Boolean, default: false }, // the starter-pack gift; everyone gets it once
    shopMonth: { type: String, default: null }, // "2026-12": month of the scrap-shop count below
    shopBought: { type: Number, default: 0 },
    seq: { type: Number, default: 0 }, // bumped by every draw; guards against two at once
  },
  // Stars on legendary items (extra copies, up to 5). Public: everyone sees them.
  itemStars: { type: Map, of: Number, default: {} },
  expoPushToken: { type: String, default: null },
  notificationPreferences: {
    publicRooms: { type: Boolean, default: true },
    friendRequests: { type: Boolean, default: true },
    friendActivity: { type: Boolean, default: true },
  },
  friendCount: { type: Number, default: 0 },
  // Referrals: code is generated lazily; reward pays out on the referee's first finished game
  referralCode: { type: String, unique: true, sparse: true },
  referredBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null, index: true },
  referralStatus: { type: String, enum: ["pending", "rewarded", null], default: null },
  referralRewardedAt: { type: Date, default: null },
  // Device had never been seen when this account was created; required to accept a code
  referralEligible: { type: Boolean, default: false },
  // Admin only; select: false keeps it out of every other response.
  lastSeenAt: { type: Date, select: false },
  createdAt: { type: Date, default: Date.now },
  // الحلة levels (game/hella/xp.game.js). level follows xp; both are public.
  xp: { type: Number, default: 0 },
  level: { type: Number, default: 1 },
  // Today's XP (Khartoum day), for the daily cap and the first-win bonus. Private.
  xpDay: {
    day: { type: String, default: null },
    earned: { type: Number, default: 0 },
    won: { type: Boolean, default: false },
  },
  // Leaving الحلة games while alive (services/leaveWait.service.js). Private.
  leaveWait: {
    day: { type: String },
    count: { type: Number },
    until: { type: Date },
  },
  xpBackfilled: { type: Number }, // XP given once for games before levels existed
  stats: {
    gamesPlayed: { type: Number, default: 0 },
    gamesWon: { type: Number, default: 0 },
    gamesLost: { type: Number, default: 0 },
    gamesDraw: { type: Number, default: 0 },
    totalKills: { type: Number, default: 0 },
    totalNightsSurvived: { type: Number, default: 0 },
    currentWinStreak: { type: Number, default: 0 },
    bestWinStreak: { type: Number, default: 0 },
  },
});

userSchema.index({ "stats.gamesWon": -1, "stats.gamesPlayed": 1 });
userSchema.index({ deviceId: 1 });
userSchema.index({ name: "text" });

module.exports = mongoose.model("User", userSchema);
