const test = require("node:test");
const assert = require("node:assert");
const path = require("path");
const jwt = require("jsonwebtoken");

process.env.JWT_SECRET = "test-admin-secret";
delete process.env.USER_JWT_SECRET;

// In-memory stand-ins for the models the auth code reads.
const users = new Map();
let settings = { authMode: "off" };
let bans = [];
let accountBans = [];
const query = (doc) => ({
  select() { return this; },
  lean() { return Promise.resolve(doc); },
  then(ok, fail) { return Promise.resolve(doc).then(ok, fail); },
});
const stub = (rel, exports) => {
  const file = require.resolve(path.join(__dirname, "..", rel));
  require.cache[file] = { id: file, filename: file, loaded: true, exports };
};
stub("api/models/user.model", {
  findById: (id) => query(users.get(String(id)) || null),
  updateOne: async ({ _id }, { $inc }) => {
    const u = users.get(String(_id));
    if (u && $inc?.tokenVersion) u.tokenVersion = (u.tokenVersion || 0) + $inc.tokenVersion;
  },
});
stub("api/models/appSettings.model", { getSettings: async () => settings });
stub("api/models/accountBan.model", { find: () => ({ select: () => ({ lean: async () => accountBans }) }) });
stub("api/models/userDevice.model", {});
stub("api/models/bannedDevice.model", {
  findOne: async ({ deviceId }) => bans.find((b) => b.deviceId === deviceId) || null,
  deleteOne: async () => {},
});

const { signUserToken, verifyUserToken, bumpTokenVersion, forgetUser } = require("../api/services/userToken.service");
const { requireUser, socketAuth, socketPlayerId, actorOf } = require("../api/middleware/userAuth");
const { session } = require("../api/controllers/auth.controller");

const A = "64b000000000000000000001";
const B = "64b000000000000000000002";
const reset = () => {
  users.clear();
  forgetUser(A);
  forgetUser(B);
  users.set(A, { _id: A, tokenVersion: 0, deviceId: "ABCDEF12", authProvider: "guest" });
  users.set(B, { _id: B, tokenVersion: 0, deviceId: null, authProvider: "guest" });
  bans = [];
  settings = { authMode: "off" };
};

// Runs an express handler against a fake req/res; resolves to { status, body, nextCalled, req }.
const run = (handler, req) =>
  new Promise((resolve) => {
    const out = { status: 200, body: null, nextCalled: false, req };
    const res = {
      status(s) { out.status = s; return this; },
      json(b) { out.body = b; resolve(out); return this; },
    };
    Promise.resolve(handler(req, res, () => { out.nextCalled = true; resolve(out); }));
  });
const req = ({ token, params = {}, body = {}, query = {} } = {}) => ({
  headers: token ? { authorization: `Bearer ${token}` } : {},
  params, body, query,
});

test("tokens verify, and refuse tampered, admin, revoked and deleted-user tokens", async () => {
  reset();
  const t = signUserToken(users.get(A));
  assert.strictEqual(await verifyUserToken(t), A);

  await assert.rejects(verifyUserToken(t.slice(0, -2) + "xx"), { code: "BAD_TOKEN" });
  const admin = jwt.sign({ adminId: A }, process.env.JWT_SECRET);
  await assert.rejects(verifyUserToken(admin), { code: "BAD_TOKEN" });
  const adminShaped = jwt.sign({ sub: A, typ: "user", v: 0 }, process.env.JWT_SECRET);
  await assert.rejects(verifyUserToken(adminShaped), { code: "BAD_TOKEN" });

  await bumpTokenVersion(A);
  await assert.rejects(verifyUserToken(t), { code: "REVOKED" });
  assert.strictEqual(await verifyUserToken(signUserToken(users.get(A))), A);

  users.delete(A);
  forgetUser(A); // what deleteAccount does
  await assert.rejects(verifyUserToken(signUserToken({ _id: A, tokenVersion: 1 })), { code: "NO_USER" });
});

test("requireUser: off lets everything through", async () => {
  reset();
  const r = await run(requireUser(), req({ params: { userId: B } }));
  assert.ok(r.nextCalled);
});

test("requireUser: soft checks tokens when sent, allows requests without one", async () => {
  reset();
  settings.authMode = "soft";
  const t = signUserToken(users.get(A));

  const noToken = await run(requireUser(), req({ body: { userId: B } }));
  assert.ok(noToken.nextCalled);

  const own = await run(requireUser(), req({ token: t, params: { userId: A } }));
  assert.ok(own.nextCalled);
  assert.strictEqual(own.req.userId, A);

  const other = await run(requireUser(), req({ token: t, body: { userId: B } }));
  assert.deepStrictEqual([other.status, other.body.code], [403, "WRONG_USER"]);

  const otherQuery = await run(requireUser(), req({ token: t, query: { userId: B } }));
  assert.strictEqual(otherQuery.status, 403);

  const bad = await run(requireUser(), req({ token: "nope", params: { userId: A } }));
  assert.deepStrictEqual([bad.status, bad.body.code], [401, "BAD_TOKEN"]);

  const report = await run(requireUser([["body", "reporter"]]), req({ token: t, body: { reporter: B } }));
  assert.strictEqual(report.status, 403);
});

test("requireUser: enforce needs a token", async () => {
  reset();
  settings.authMode = "enforce";
  const none = await run(requireUser(), req({ params: { userId: A } }));
  assert.deepStrictEqual([none.status, none.body.code], [401, "AUTH_REQUIRED"]);
  const ok = await run(requireUser(), req({ token: signUserToken(users.get(A)), params: { userId: A } }));
  assert.ok(ok.nextCalled);
});

test("sockets: token sets the player; claims must match it", async () => {
  reset();
  const connect = (auth) =>
    new Promise((resolve) => {
      const socket = { handshake: { auth } };
      socketAuth(socket, (err) => resolve({ socket, err }));
    });
  const t = signUserToken(users.get(A));

  settings.authMode = "off";
  assert.strictEqual((await connect({ token: t })).socket.authUserId, undefined);

  settings.authMode = "soft";
  const soft = await connect({ token: t });
  assert.strictEqual(soft.socket.authUserId, A);
  assert.strictEqual(socketPlayerId(soft.socket, A), A);
  assert.strictEqual(socketPlayerId(soft.socket, B), null);
  assert.strictEqual(socketPlayerId(soft.socket, undefined), A);
  const stale = await connect({ token: "nope" });
  assert.ok(!stale.err && !stale.socket.authUserId);
  assert.strictEqual(socketPlayerId(stale.socket, B), B); // old behaviour without a token

  settings.authMode = "enforce";
  assert.strictEqual((await connect({})).err.message, "AUTH_REQUIRED");
  assert.strictEqual((await connect({ token: "nope" })).err.message, "AUTH_REQUIRED");
  assert.ok(!(await connect({ token: t })).err);

  assert.strictEqual(actorOf({ playerId: B, authUserId: A }), B);
  assert.strictEqual(actorOf({ authUserId: A }), A);
  assert.strictEqual(actorOf({}), null);
});

test("/auth/session gives a token only to the device the account was made on", async () => {
  reset();
  const ok = await run(session, req({ body: { userId: A, deviceId: " abcdef12 " } }));
  assert.strictEqual(await verifyUserToken(ok.body.data.token), A);

  const wrong = await run(session, req({ body: { userId: A, deviceId: "other" } }));
  assert.deepStrictEqual([wrong.status, wrong.body.code], [403, "DEVICE_MISMATCH"]);

  const none = await run(session, req({ body: { userId: A } }));
  assert.strictEqual(none.body.code, "DEVICE_MISMATCH");

  const noDevice = await run(session, req({ body: { userId: B, deviceId: "anything" } }));
  assert.deepStrictEqual([noDevice.status, noDevice.body.code, noDevice.body.authProvider], [409, "NO_DEVICE", "guest"]);

  const missing = await run(session, req({ body: { userId: "64b0000000000000000000ff", deviceId: "x" } }));
  assert.strictEqual(missing.status, 404);

  bans = [{ deviceId: "abcdef12", reason: "cheating" }];
  const banned = await run(session, req({ body: { userId: A, deviceId: "ABCDEF12" } }));
  assert.deepStrictEqual([banned.status, banned.body.code], [403, "DEVICE_BANNED"]);
});
