const jwt = require("jsonwebtoken");
const config = require("../../config/config");
const User = require("../models/user.model");

// tokenVersion per user, so a request doesn't always cost a DB read. Single process: bumps clear it at once.
const VERSION_TTL = 60 * 1000;
const versions = new Map(); // userId -> { v, at }

class TokenError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

// No expiry: a guest has no other way to log in again. Revoke with bumpTokenVersion.
function signUserToken(user) {
  if (!config.userJwtSecret) throw new Error("USER_JWT_SECRET / JWT_SECRET is not set");
  return jwt.sign({ sub: String(user._id), typ: "user", v: user.tokenVersion || 0 }, config.userJwtSecret);
}

async function currentVersion(userId) {
  const hit = versions.get(userId);
  if (hit && Date.now() - hit.at < VERSION_TTL) return hit.v;
  const user = await User.findById(userId).select("tokenVersion").lean();
  const v = user ? user.tokenVersion || 0 : null;
  if (v === null) versions.delete(userId);
  else versions.set(userId, { v, at: Date.now() });
  return v;
}

// Resolves to the user id, or throws TokenError(BAD_TOKEN | NO_USER | REVOKED).
async function verifyUserToken(token) {
  let claims;
  try {
    claims = jwt.verify(token, config.userJwtSecret);
  } catch {
    throw new TokenError("BAD_TOKEN");
  }
  if (claims.typ !== "user" || !claims.sub) throw new TokenError("BAD_TOKEN");
  const v = await currentVersion(claims.sub);
  if (v === null) throw new TokenError("NO_USER");
  if ((claims.v || 0) !== v) throw new TokenError("REVOKED");
  return claims.sub;
}

async function bumpTokenVersion(userId) {
  await User.updateOne({ _id: userId }, { $inc: { tokenVersion: 1 } });
  versions.delete(String(userId));
}

const forgetUser = (userId) => versions.delete(String(userId));

module.exports = { signUserToken, verifyUserToken, bumpTokenVersion, forgetUser, TokenError };
