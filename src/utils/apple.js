const jwt = require("jsonwebtoken");
const { createPublicKey } = require("crypto");
const config = require("../config/config");

const APPLE = "https://appleid.apple.com";
const KEYS_TTL = 24 * 60 * 60 * 1000;
const KEYS_RETRY = 60 * 1000;

let keys = { at: 0, byKid: new Map() };

const request = (path, options) =>
  fetch(`${APPLE}${path}`, { ...options, signal: AbortSignal.timeout(8000) });

async function publicKey(kid) {
  const age = Date.now() - keys.at;
  if (age > KEYS_TTL || (!keys.byKid.has(kid) && age > KEYS_RETRY)) {
    try {
      const res = await request("/auth/keys");
      if (!res.ok) throw new Error(`Apple keys: ${res.status}`);
      const body = await res.json();
      keys = {
        at: Date.now(),
        byKid: new Map(body.keys.map((k) => [k.kid, createPublicKey({ key: k, format: "jwk" })])),
      };
    } catch (err) {
      if (!keys.byKid.has(kid)) throw err;
    }
  }
  const key = keys.byKid.get(kid);
  if (!key) throw new jwt.JsonWebTokenError("unknown Apple key");
  return key;
}

// Throws a JsonWebTokenError when the token isn't Apple's, isn't for this app, or has expired.
async function verifyAppleToken(identityToken) {
  const decoded = jwt.decode(identityToken, { complete: true });
  if (!decoded?.header?.kid) throw new jwt.JsonWebTokenError("malformed Apple token");
  const payload = jwt.verify(identityToken, await publicKey(decoded.header.kid), {
    algorithms: ["RS256"],
    issuer: APPLE,
    audience: config.apple.clientId,
  });
  // Apple sends email_verified as a boolean or a string.
  const verified = payload.email_verified === true || payload.email_verified === "true";
  return {
    appleId: payload.sub,
    email: verified && payload.email ? payload.email.trim().toLowerCase() : null,
  };
}

const canRevoke = () => !!(config.apple.teamId && config.apple.keyId && config.apple.privateKey);

const clientSecret = () =>
  jwt.sign({}, config.apple.privateKey, {
    algorithm: "ES256",
    keyid: config.apple.keyId,
    issuer: config.apple.teamId,
    subject: config.apple.clientId,
    audience: APPLE,
    expiresIn: "5m",
  });

async function post(path, fields) {
  const res = await request(path, {
    method: "POST",
    body: new URLSearchParams({
      client_id: config.apple.clientId,
      client_secret: clientSecret(),
      ...fields,
    }),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`Apple ${path}: ${res.status} ${text.slice(0, 200)}`);
  return text;
}

// The refresh token is kept only to revoke it when the account is deleted.
const exchangeAppleCode = async (code) =>
  JSON.parse(await post("/auth/token", { grant_type: "authorization_code", code })).refresh_token;

const revokeAppleToken = (token) =>
  post("/auth/revoke", { token, token_type_hint: "refresh_token" });

module.exports = { verifyAppleToken, canRevoke, exchangeAppleCode, revokeAppleToken };
