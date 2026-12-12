const test = require("node:test");
const assert = require("node:assert");
const crypto = require("crypto");
const { verifySsvQuery, setKeysForTest } = require("../api/services/admobSsv.service");

// A stand-in for Google's signing key; verifySsvQuery uses its public half.
const { privateKey, publicKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
setKeysForTest(new Map([["3335741209", publicKey]]));

const sign = (content) => crypto.sign("sha256", Buffer.from(content, "utf8"), privateKey).toString("base64url");
const callback = (params, { signWith = (q) => q, keyId = "3335741209" } = {}) => {
  const query = params.join("&");
  return `${query}&signature=${sign(signWith(query))}&key_id=${keyId}`;
};
const BASE = [
  "ad_network=5450213213286189855",
  "ad_unit=8830387919",
  "custom_data=r1a2b3",
  "reward_amount=1",
  "reward_item=coins",
  "timestamp=1797100000000",
  "transaction_id=148cc85a",
  "user_id=64b000000000000000000001",
];

test("a callback Google signed verifies and returns its parameters", async () => {
  const p = await verifySsvQuery(callback(BASE));
  assert.strictEqual(p.user_id, "64b000000000000000000001");
  assert.strictEqual(p.custom_data, "r1a2b3");
  assert.strictEqual(p.transaction_id, "148cc85a");
  assert.strictEqual(p.signature, undefined);
});

test("escaped values: the decoded query is what is signed", async () => {
  const params = [...BASE.slice(0, 4), "reward_item=gold%20coins", ...BASE.slice(5)];
  const p = await verifySsvQuery(callback(params, { signWith: decodeURIComponent }));
  assert.strictEqual(p.reward_item, "gold coins");
});

test("changed parameters, a foreign key, unknown keys and broken queries are refused", async () => {
  const good = callback(BASE);
  const otherUser = good.replace("user_id=64b000000000000000000001", "user_id=64b000000000000000000002");
  await assert.rejects(verifySsvQuery(otherUser), { code: "BAD_SIGNATURE" });

  const { privateKey: forger } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  const q = BASE.join("&");
  const forged = `${q}&signature=${crypto.sign("sha256", Buffer.from(q), forger).toString("base64url")}&key_id=3335741209`;
  await assert.rejects(verifySsvQuery(forged), { code: "BAD_SIGNATURE" });

  await assert.rejects(verifySsvQuery(callback(BASE, { keyId: "999" })), { code: "UNKNOWN_KEY" });
  await assert.rejects(verifySsvQuery(BASE.join("&")), { code: "BAD_QUERY" });
  await assert.rejects(verifySsvQuery("signature=abc&key_id=1"), { code: "BAD_QUERY" });
});
