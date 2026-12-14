const mongoose = require("mongoose");

// Errors and hangs reported by the app (and hella load reports). Deleted after 30 days.
const clientLogSchema = new mongoose.Schema(
  {
    kind: { type: String, required: true },
    // Groups the same problem across players: kind + normalised message.
    key: { type: String, required: true },
    message: { type: String, default: "" },
    stack: { type: String, default: "" },
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    roomId: { type: String, default: null },
    phase: { type: String, default: null },
    mode: { type: String, default: null },
    screen: { type: String, default: null },
    app: { type: String, default: null },
    update: { type: String, default: null },
    platform: { type: String, default: null },
    // Same report repeated on the client before it was sent.
    count: { type: Number, default: 1 },
    data: { type: mongoose.Schema.Types.Mixed, default: null },
    // The client's last events before the report, oldest first.
    crumbs: { type: [String], default: [] },
    clientAt: { type: Date, default: null },
    createdAt: { type: Date, default: Date.now },
  },
  { versionKey: false },
);

clientLogSchema.index({ createdAt: 1 }, { expireAfterSeconds: 30 * 24 * 3600 });
clientLogSchema.index({ key: 1, createdAt: -1 });
clientLogSchema.index({ user: 1, createdAt: -1 });

module.exports = mongoose.model("ClientLog", clientLogSchema);
