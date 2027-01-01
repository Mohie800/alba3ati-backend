const mongoose = require("mongoose");

const bannedDeviceSchema = new mongoose.Schema({
  deviceId: { type: String, required: true, unique: true, index: true },
  reason: { type: String, required: true },
  // Set when the phone was banned along with this account; unbanning either lifts both.
  account: { type: mongoose.Schema.Types.ObjectId, ref: "User", index: true },
  bannedBy: { type: mongoose.Schema.Types.ObjectId, ref: "Admin", default: null },
  bannedAt: { type: Date, default: Date.now },
  expiresAt: { type: Date, default: null },
});

module.exports = mongoose.model("BannedDevice", bannedDeviceSchema);
