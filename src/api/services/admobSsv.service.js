const crypto = require("crypto");

// AdMob rewarded-ad server-side verification. Reference: Tink RewardedAdsVerifier.
// ADMOB_SSV_KEYS_URL lets local tests sign their own callbacks; ignored in production.
const KEYS_URL =
  (process.env.NODE_ENV !== "production" && process.env.ADMOB_SSV_KEYS_URL) ||
  "https://www.gstatic.com/admob/reward/verifier-keys.json";
const KEYS_TTL = 12 * 60 * 60 * 1000; // Google: cache for at most 24 hours
const MIN_REFETCH = 60 * 1000; // an unknown key_id refetches at most once a minute

let keys = new Map(); // keyId -> KeyObject
let fetchedAt = 0;
let fetching = null;

class SsvError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

async function loadKeys() {
  const res = await fetch(KEYS_URL, { signal: AbortSignal.timeout(5000) });
  if (!res.ok) throw new SsvError("KEYS_UNAVAILABLE");
  const body = await res.json();
  const next = new Map();
  for (const k of body.keys || []) {
    try {
      next.set(String(k.keyId), crypto.createPublicKey({ key: Buffer.from(k.base64, "base64"), format: "der", type: "spki" }));
    } catch {}
  }
  if (!next.size) throw new SsvError("KEYS_UNAVAILABLE");
  keys = next;
  fetchedAt = Date.now();
}

async function keyFor(keyId) {
  const stale = Date.now() - fetchedAt > KEYS_TTL;
  if (stale || (!keys.has(keyId) && Date.now() - fetchedAt > MIN_REFETCH)) {
    if (!fetching) fetching = loadKeys().finally(() => (fetching = null));
    try {
      await fetching;
    } catch (err) {
      if (!keys.size) throw err.code ? err : new SsvError("KEYS_UNAVAILABLE");
    }
  }
  return keys.get(keyId) || null;
}

// Java URI.getQuery() decodes %XX but leaves "+" alone; decodeURIComponent does the same.
const decode = (s) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

// Resolves to the callback's parameters if Google signed them; throws SsvError otherwise.
async function verifySsvQuery(rawQuery) {
  const i = rawQuery.indexOf("signature=");
  if (i <= 0 || rawQuery[i - 1] !== "&") throw new SsvError("BAD_QUERY");
  const tail = new URLSearchParams(rawQuery.slice(i));
  const signature = tail.get("signature");
  const keyId = tail.get("key_id");
  if (!signature || !keyId) throw new SsvError("BAD_QUERY");

  const key = await keyFor(keyId);
  if (!key) throw new SsvError("UNKNOWN_KEY");

  const sig = Buffer.from(signature, "base64url");
  const signedRaw = rawQuery.slice(0, i - 1);
  // Tink signs the decoded query; the raw form is accepted too (identical when nothing is escaped).
  const ok = [decode(signedRaw), signedRaw].some((data) =>
    crypto.verify("sha256", Buffer.from(data, "utf8"), key, sig),
  );
  if (!ok) throw new SsvError("BAD_SIGNATURE");

  const params = {};
  for (const [k, v] of new URLSearchParams(signedRaw)) params[k] = v;
  return params;
}

// Tests only: use these keys instead of Google's.
function setKeysForTest(map) {
  keys = map;
  fetchedAt = Date.now();
}

module.exports = { verifySsvQuery, SsvError, setKeysForTest, KEYS_URL };
