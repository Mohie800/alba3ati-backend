const mongoose = require("mongoose");

// One per verified AdMob SSV callback; transactionId makes Google's retries no-ops.
const adRewardGrantSchema = new mongoose.Schema({
  transactionId: { type: String, required: true, unique: true },
  user: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  // custom_data: the id the app made up for this ad, so it can ask whether it was paid.
  ref: { type: String, default: null },
  adNetwork: { type: String, default: null },
  adUnit: { type: String, default: null },
  // credited | logged (client mode: verified but paid by the app's claim) | daily_limit | no_user
  status: { type: String, required: true },
  earned: { type: Number, default: 0 },
  createdAt: { type: Date, default: Date.now },
});

adRewardGrantSchema.index({ ref: 1 });
adRewardGrantSchema.index({ createdAt: -1 });

module.exports = mongoose.model("AdRewardGrant", adRewardGrantSchema);
