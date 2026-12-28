const mongoose = require("mongoose");

const savedReplySchema = new mongoose.Schema({
  title: { type: String, required: true, trim: true, maxlength: 60 },
  body: { type: String, required: true, trim: true, maxlength: 2000 },
  createdAt: { type: Date, default: Date.now },
});

module.exports = mongoose.model("SavedReply", savedReplySchema);
