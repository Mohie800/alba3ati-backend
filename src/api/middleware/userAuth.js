const AppSettings = require("../models/appSettings.model");
const { verifyUserToken } = require("../services/userToken.service");
const { accountBan, refuseBanned } = require("../services/accountBan.service");

// Shown in the admin panel to judge how many clients send tokens.
const stats = {
  since: new Date(),
  http: { withToken: 0, withoutToken: 0, rejected: 0 },
  sockets: { withToken: 0, withoutToken: 0, rejected: 0 },
};

// off: nothing checked. soft: tokens checked when sent. enforce: token required.
async function authMode() {
  try {
    const settings = await AppSettings.getSettings();
    return ["soft", "enforce"].includes(settings.authMode) ? settings.authMode : "off";
  } catch {
    return "off";
  }
}

const bearer = (req) => {
  const h = req.headers.authorization;
  return h && h.startsWith("Bearer ") ? h.slice(7).trim() : null;
};

const DEFAULT_FIELDS = [
  ["params", "userId"],
  ["body", "userId"],
  ["query", "userId"],
];

const deny = (res, status, code) =>
  res.status(status).json({ success: false, code, error: "سجّل دخولك تاني" });

// The user id the request names (in `fields`) must be the token's. Sets req.userId when a token is checked.
// always: needs a token whatever the mode, for routes only new apps call.
function requireUser(fields = DEFAULT_FIELDS, { always = false } = {}) {
  return async (req, res, next) => {
    const mode = always ? "enforce" : await authMode();
    if (mode === "off") return next();

    const token = bearer(req);
    if (!token) {
      if (mode === "enforce") {
        stats.http.rejected++;
        return deny(res, 401, "AUTH_REQUIRED");
      }
      stats.http.withoutToken++;
      return next();
    }

    let userId;
    try {
      userId = await verifyUserToken(token);
    } catch (err) {
      stats.http.rejected++;
      return deny(res, 401, err.code || "BAD_TOKEN");
    }
    for (const [source, key] of fields) {
      const claimed = req[source]?.[key];
      if (claimed != null && claimed !== "" && String(claimed) !== userId) {
        stats.http.rejected++;
        return deny(res, 403, "WRONG_USER");
      }
    }
    // A failed read lets the player through, as the phone check does.
    const ban = await accountBan(userId).catch(() => null);
    if (ban) return refuseBanned(res, ban);
    req.userId = userId;
    stats.http.withToken++;
    next();
  };
}

// Socket.IO middleware: sets socket.authUserId from handshake auth.token.
async function socketAuth(socket, next) {
  const mode = await authMode();
  if (mode === "off") return next();
  const token = socket.handshake.auth?.token;
  if (token) {
    try {
      socket.authUserId = await verifyUserToken(token);
      stats.sockets.withToken++;
      return next();
    } catch (err) {
      stats.sockets.rejected++;
      if (mode === "enforce") return next(Object.assign(new Error("AUTH_REQUIRED"), { data: { code: err.code } }));
      return next(); // soft: a stale token falls back to the old behaviour
    }
  }
  if (mode === "enforce") {
    stats.sockets.rejected++;
    return next(Object.assign(new Error("AUTH_REQUIRED"), { data: { code: "AUTH_REQUIRED" } }));
  }
  stats.sockets.withoutToken++;
  next();
}

// The player a socket acts as: its token's user, else (off/soft, no token) whoever it claims. Null on a mismatch.
function socketPlayerId(socket, claimed) {
  const c = claimed != null && claimed !== "" ? String(claimed) : null;
  if (socket.authUserId) return c && c !== socket.authUserId ? null : socket.authUserId;
  return c;
}

// Who a socket is, when the server knows: its seat, else its token. Null for an unseated socket with no token.
const actorOf = (socket) => socket.playerId || socket.authUserId || null;

module.exports = { requireUser, socketAuth, socketPlayerId, actorOf, authMode, stats };
