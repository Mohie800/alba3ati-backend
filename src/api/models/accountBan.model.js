const mongoose = require("mongoose");

// Follows the account to any phone. Its known phones are banned too, as BannedDevice rows with `account` set.
const accountBanSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, unique: true },
  // frozen: stopped by the speed check, waiting for an admin
  status: { type: String, enum: ["banned", "frozen"], default: "banned" },
  reason: { type: String, required: true },
  bannedBy: { type: mongoose.Schema.Types.ObjectId, ref: "Admin", default: null },
  bannedAt: { type: Date, default: Date.now },
  expiresAt: { type: Date, default: null },
  // The match that froze it
  game: {
    roomId: String,
    gameNumber: Number,
    mode: { type: String },
    seconds: Number,
    players: Number,
  },
});

accountBanSchema.index({ status: 1, bannedAt: -1 });

module.exports = mongoose.model("AccountBan", accountBanSchema);
