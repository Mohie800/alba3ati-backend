const crypto = require("crypto");
const { ipKeyGenerator } = require("express-rate-limit");
const config = require("../../config/config");
const SignupCount = require("../models/signupCount.model");

// Real players: 3 at most from one address in a day (2026-12). Phones on one mobile network can share an address.
const DAILY_LIMIT = 10;
const DAY = 24 * 60 * 60 * 1000;

const isLocal = (ip) => !ip || /^(::1$|(::ffff:)?(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.))/.test(ip);

function keyOf(ip, now) {
  const hash = crypto.createHmac("sha256", config.jwtSecret || "").update(ipKeyGenerator(ip)).digest("hex");
  return `${new Date(now).toISOString().slice(0, 10)}:${hash.slice(0, 32)}`;
}

// Counts one guest sign-up from this address. False once the day's limit is used up.
async function takeSignup(ip, now = Date.now()) {
  if (config.env !== "production" && isLocal(ip)) return true;
  const count = () =>
    SignupCount.findOneAndUpdate(
      { _id: keyOf(ip, now) },
      { $inc: { n: 1 }, $setOnInsert: { expiresAt: new Date(now + 2 * DAY) } },
      { upsert: true, new: true },
    ).lean();
  try {
    // Two first sign-ups at once: the loser of the insert just counts again.
    const row = await count().catch((err) => (err.code === 11000 ? count() : Promise.reject(err)));
    return row.n <= DAILY_LIMIT;
  } catch (err) {
    console.error("Signup limit error:", err.message);
    return true;
  }
}

module.exports = { takeSignup, DAILY_LIMIT };
