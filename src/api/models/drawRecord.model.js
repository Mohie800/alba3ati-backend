const mongoose = require("mongoose");

// One per item drawn; the app shows a player's last 60.
const drawRecordSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  banner: { type: String, required: true },
  itemId: { type: String, required: true },
  rarity: { type: String, required: true },
  newItem: { type: Boolean, default: false },
  star: { type: Number, default: 0 },
  scrap: { type: Number, default: 0 },
  createdAt: { type: Date, default: Date.now },
});

drawRecordSchema.index({ user: 1, createdAt: -1 });

module.exports = mongoose.model("DrawRecord", drawRecordSchema);
