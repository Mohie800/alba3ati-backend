const test = require("node:test");
const assert = require("node:assert");
const jwt = require("jsonwebtoken");
const { generateKeyPairSync } = require("crypto");

const signIn = generateKeyPairSync("rsa", { modulusLength: 2048 });
const other = generateKeyPairSync("rsa", { modulusLength: 2048 });
const secret = generateKeyPairSync("ec", { namedCurve: "P-256" });

process.env.JWT_SECRET = "test-admin-secret";
process.env.APPLE_CLIENT_ID = "com.alba3ati.app";
process.env.APPLE_TEAM_ID = "TEAM123456";
process.env.APPLE_KEY_ID = "KEY1234567";
// As it sits in .env: one line with escaped newlines.
process.env.APPLE_PRIVATE_KEY = secret.privateKey.export({ type: "pkcs8", format: "pem" }).replace(/\n/g, "\\n");

const calls = [];
global.fetch = async (url, options = {}) => {
  calls.push({ url, body: options.body });
  if (url.endsWith("/auth/keys")) {
    const jwk = { ...signIn.publicKey.export({ format: "jwk" }), kid: "k1", alg: "RS256", use: "sig" };
    return new Response(JSON.stringify({ keys: [jwk] }));
  }
  if (url.endsWith("/auth/token")) return new Response(JSON.stringify({ refresh_token: "r1" }));
  if (url.endsWith("/auth/revoke")) return new Response("");
  return new Response("", { status: 404 });
};

const { verifyAppleToken, exchangeAppleCode, revokeAppleToken } = require("../utils/apple");

const token = (claims = {}, { key = signIn.privateKey, kid = "k1", ...options } = {}) =>
  jwt.sign({ sub: "apple-1", email: "A@Example.com", email_verified: "true", ...claims }, key, {
    algorithm: "RS256",
    keyid: kid,
    issuer: "https://appleid.apple.com",
    audience: "com.alba3ati.app",
    expiresIn: "5m",
    ...options,
  });

test("a real Apple token gives the id and the verified email", async () => {
  assert.deepStrictEqual(await verifyAppleToken(token()), { appleId: "apple-1", email: "a@example.com" });
  assert.strictEqual((await verifyAppleToken(token({ email_verified: false }))).email, null);
  assert.strictEqual((await verifyAppleToken(token({ email: undefined }))).email, null);
});

test("refuses forged, foreign, expired and malformed tokens", async () => {
  const bad = [
    token({}, { key: other.privateKey }),
    token({}, { kid: "unknown" }),
    token({}, { audience: "com.other.app" }),
    token({}, { issuer: "https://evil.example" }),
    token({}, { expiresIn: -10 }),
    jwt.sign({ sub: "apple-1" }, "x", { keyid: "k1", algorithm: "HS256" }),
    "nope",
  ];
  for (const t of bad) await assert.rejects(verifyAppleToken(t), /./);
  // An unknown key id must not make us fetch Apple's keys on every request.
  assert.strictEqual(calls.filter((c) => c.url.endsWith("/auth/keys")).length, 1);
});

test("exchanges the code and revokes with a client secret Apple can verify", async () => {
  assert.strictEqual(await exchangeAppleCode("code1"), "r1");
  await revokeAppleToken("r1");
  const [exchange, revoke] = calls.slice(-2).map((c) => Object.fromEntries(c.body));
  assert.strictEqual(exchange.code, "code1");
  assert.strictEqual(revoke.token, "r1");
  const claims = jwt.verify(revoke.client_secret, secret.publicKey, {
    algorithms: ["ES256"],
    audience: "https://appleid.apple.com",
    issuer: "TEAM123456",
    subject: "com.alba3ati.app",
  });
  assert.ok(claims.exp > claims.iat);
  assert.strictEqual(jwt.decode(revoke.client_secret, { complete: true }).header.kid, "KEY1234567");
});
