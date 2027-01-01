const mongoose = require("mongoose");

// Every phone an account has signed in on; User.deviceId only keeps the last one.
const userDeviceSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  deviceId: { type: String, required: true },
  firstSeenAt: { type: Date, default: Date.now },
});

userDeviceSchema.index({ user: 1, deviceId: 1 }, { unique: true });

module.exports = mongoose.model("UserDevice", userDeviceSchema);
