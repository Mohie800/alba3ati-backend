const test = require("node:test");
const assert = require("node:assert");
const path = require("path");
const bcrypt = require("bcrypt");
const express = require("express");
const jwt = require("jsonwebtoken");

process.env.JWT_SECRET = "test-admin-secret";

const ID = "64b000000000000000000001";
let admin;
let dbDown = false;
const file = require.resolve(path.join(__dirname, "../api/models/admin.model"));
require.cache[file] = {
  id: file,
  filename: file,
  loaded: true,
  exports: {
    findOne: async ({ username }) => (admin && username === admin.username ? admin : null),
    findById: () => {
      const run = async () => {
        if (dbDown) throw new Error("db down");
        return admin;
      };
      const q = { select: () => q, lean: run, then: (ok, fail) => run().then(ok, fail) };
      return q;
    },
  },
};

let server, base;
const setPassword = async (p) => {
  admin = { _id: ID, username: "admin", passwordHash: await bcrypt.hash(p, 4) };
};
const login = (password, ip, extra = {}) =>
  fetch(`${base}/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Forwarded-For": ip },
    body: JSON.stringify({ username: "admin", password, ...extra }),
  });
const profile = async (token) =>
  (await fetch(`${base}/profile`, { headers: { Authorization: `Bearer ${token}` } })).status;
const tokenFor = async (password, ip) => (await (await login(password, ip)).json()).data.token;

test.before(async () => {
  const app = express();
  app.set("trust proxy", 1);
  app.use(express.json());
  app.use("/", require("../api/routes/admin.route"));
  await new Promise((r) => (server = app.listen(0, "127.0.0.1", r)));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => {
  server.closeAllConnections();
  server.close();
});
test.beforeEach(async () => {
  dbDown = false;
  await setPassword("first");
});

test("changing the password ends older sessions", async () => {
  const old = await tokenFor("first", "10.0.0.1");
  assert.equal(await profile(old), 200);
  await setPassword("second");
  assert.equal(await profile(old), 401);
  assert.equal(await profile(await tokenFor("second", "10.0.0.1")), 200);
});

test("tokens from before this change and deleted admins are refused", async () => {
  assert.equal(await profile(jwt.sign({ adminId: ID }, process.env.JWT_SECRET)), 401);
  const token = await tokenFor("first", "10.0.0.2");
  admin = null;
  assert.equal(await profile(token), 401);
});

test("a database error does not log the admin out", async () => {
  const token = await tokenFor("first", "10.0.0.3");
  dbDown = true;
  assert.equal(await profile(token), 500);
});

test("ten failed logins block that IP only, whatever userId is sent", async () => {
  for (let i = 0; i < 10; i++) assert.equal((await login("bad", "10.0.0.4", { userId: `u${i}` })).status, 401);
  const blocked = await login("first", "10.0.0.4", { userId: "new" });
  assert.equal(blocked.status, 429);
  assert.match((await blocked.json()).message, /Too many/);
  assert.equal((await login("first", "10.0.0.5")).status, 200);
});

test("successful logins are not counted", async () => {
  for (let i = 0; i < 12; i++) assert.equal((await login("first", "10.0.0.6")).status, 200);
});

test("login refuses non-text credentials", async () => {
  assert.equal((await login("first", "10.0.0.7", { username: { $ne: null } })).status, 400);
});
