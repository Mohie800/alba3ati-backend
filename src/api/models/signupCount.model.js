const mongoose = require("mongoose");

// Guest accounts made from one address in one day. _id is "<day>:<hashed address>".
const signupCountSchema = new mongoose.Schema({
  _id: { type: String },
  n: { type: Number, default: 0 },
  expiresAt: { type: Date, required: true },
});

signupCountSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model("SignupCount", signupCountSchema);
