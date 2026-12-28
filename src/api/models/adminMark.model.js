const mongoose = require("mongoose");

// What an admin decided about something that has no document of its own.
const adminMarkSchema = new mongoose.Schema({
  kind: { type: String, enum: ["suspicious", "error"], required: true },
  key: { type: String, required: true },
  status: { type: String, enum: ["reviewed", "fixed", "ignored"], required: true },
  games: { type: Number }, // suspicious: flagged games when it was reviewed
  releases: { type: [String], default: undefined }, // error: app releases already reporting it when marked fixed
  by: { type: mongoose.Schema.Types.ObjectId, ref: "Admin", default: null },
  at: { type: Date, default: Date.now },
});

adminMarkSchema.index({ kind: 1, key: 1 }, { unique: true });

module.exports = mongoose.model("AdminMark", adminMarkSchema);
