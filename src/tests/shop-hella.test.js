// Tests always run on the built-in placeholder map, never a locally built pack.
process.env.HELLA_PACKS_DIR = require("path").join(__dirname, "no-such-packs");
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");

// In-memory models, so no Mongo is required.
const stub = (rel, exports) => {
  const file = require.resolve(path.join(__dirname, "..", rel));
  require.cache[file] = { id: file, filename: file, loaded: true, exports };
};
const query = (v) => Object.assign(Promise.resolve(v), { lean: () => query(v), select: () => query(v), sort: () => query(v) });

const items = [
  { itemId: "wreath", type: "frame", price: 100, isActive: true },
  { itemId: "pet_goat", type: "hellaPet", name: "غنماية", rarity: "common", price: 800, isActive: true },
  { itemId: "pet_cat", type: "hellaPet", price: 1200, isActive: true },
];
const users = new Map();
let settings = {};

const matches = (doc, filter) =>
  Object.entries(filter).every(([k, v]) => {
    const have = doc[k];
    if (v && typeof v === "object" && !Array.isArray(v)) {
      if ("$gte" in v && !(have >= v.$gte)) return false;
      if ("$ne" in v && (Array.isArray(have) ? have.includes(v.$ne) : have === v.$ne)) return false;
      if ("$nin" in v && v.$nin.includes(have)) return false;
      if ("$in" in v && !v.$in.includes(have)) return false;
      return true;
    }
    return Array.isArray(have) ? have.includes(v) : have === v;
  });

stub("api/models/shopItem.model", {
  find: (filter) => query(items.filter((i) => matches(i, filter))),
  findOne: (filter) => query(items.find((i) => matches(i, filter)) || null),
});
stub("api/models/user.model", {
  findById: (id) => query(users.get(id) || null),
  exists: async ({ _id }) => users.has(_id),
  findOneAndUpdate: (filter, update) => {
    const u = users.get(filter._id);
    if (!u || !matches(u, { ...filter, _id: u._id })) return query(null);
    for (const [k, n] of Object.entries(update.$inc || {})) u[k] += n;
    for (const [k, v] of Object.entries(update.$addToSet || {})) if (!u[k].includes(v)) u[k].push(v);
    for (const [k, v] of Object.entries(update.$set || {})) {
      const [a, b] = k.split(".");
      if (b) u[a][b] = v;
      else u[a] = v;
    }
    return query(u);
  },
});
stub("api/models/coinTransaction.model", { create: async () => {} });
stub("api/models/appSettings.model", { getSettings: async () => settings });

const shop = require("../api/controllers/shop.controller");
const { HellaSim } = require("../api/game/hella/sim.game");

function newUser(coins = 1000) {
  users.clear();
  users.set("u", { _id: "u", coins, ownedFrames: [], ownedNameColors: [], ownedProfilePictures: [], ownedHellaItems: [], hellaLoadout: { pet: null } });
  return users.get("u");
}

async function call(handler, req) {
  const res = { statusCode: 200 };
  res.status = (c) => ((res.statusCode = c), res);
  res.json = (b) => ((res.body = b), res);
  await handler({ params: {}, query: {}, body: {}, ...req }, res);
  return res;
}

test("the coin shop never lists pets", async () => {
  const res = await call(shop.getItems, { query: { hella: "1" } });
  assert.deepEqual(res.body.data.items.map((i) => i.itemId), ["wreath"]);
});

test("owned pets come back with their names for دولابك", async () => {
  const u = newUser();
  assert.deepEqual((await call(shop.getOwned, { params: { userId: "u" } })).body.data.hellaItems, []);
  u.ownedHellaItems.push("pet_goat");
  const d = (await call(shop.getOwned, { params: { userId: "u" } })).body.data;
  assert.deepEqual(d.hellaItems.map((i) => [i.itemId, i.name]), [["pet_goat", "غنماية"]]);
  assert.deepEqual(d.hellaLoadout, { pet: null });
});

test("pets can't be bought with coins, even with direct buy open", async () => {
  const u = newUser(1000);
  settings = {};
  const pet = await call(shop.purchase, { body: { userId: "u", itemId: "pet_goat" } });
  assert.equal(pet.statusCode, 410);
  assert.equal(pet.body.error, "not_for_sale");
  assert.equal(u.coins, 1000);
  assert.deepEqual(u.ownedHellaItems, []);
  const frame = await call(shop.purchase, { body: { userId: "u", itemId: "wreath" } });
  assert.equal(frame.statusCode, 200);
});

test("only an owned pet can be equipped, only in the pet slot, and null takes it off", async () => {
  const u = newUser();
  const equip = (body) => call(shop.equipHella, { params: { userId: "u" }, body });
  assert.equal((await equip({ slot: "pet", itemId: "pet_goat" })).body.error, "not_owned");
  u.ownedHellaItems.push("pet_goat");
  u.ownedFrames.push("wreath");
  assert.equal((await equip({ slot: "pet", itemId: "wreath" })).body.error, "wrong_slot");
  assert.equal((await equip({ slot: "hat", itemId: "pet_goat" })).body.error, "bad_request");
  const ok = await equip({ slot: "pet", itemId: "pet_goat" });
  assert.deepEqual(ok.body.hellaLoadout, { pet: "pet_goat" });
  assert.equal(u.hellaLoadout.pet, "pet_goat");
  await equip({ slot: "pet", itemId: null });
  assert.equal(u.hellaLoadout.pet, null);
});

test("the roster carries each player's pet, and nothing for players without one", () => {
  const events = [];
  const sim = new HellaSim("r1", { toRoom: (e, d) => events.push({ e, d }) });
  sim.setMatch({
    phase: "walk",
    players: [
      { userId: "a", name: "a", roleId: "1", alive: true, pet: "pet_goat" },
      { userId: "b", name: "b", roleId: "10", alive: true },
    ],
    chores: [],
    progress: { done: 0, total: 0 },
  });
  sim.stop();
  const roster = [...events].reverse().find((x) => x.e === "roster").d.players;
  assert.deepEqual(roster.find((p) => p.id === "a").lo, { p: "pet_goat" });
  assert.equal("lo" in roster.find((p) => p.id === "b"), false);
});

test("the server picks pet meetings and tells everyone who can see them", () => {
  const sim = new HellaSim("r2", { toRoom: () => {} });
  const at = { a: [100, 100], b: [140, 100], c: [120, 120], d: [130, 110], far: [2000, 2000] };
  sim.setMatch({
    phase: "walk",
    players: [
      { userId: "a", name: "a", roleId: "10", alive: true, pet: "pet_goat" },
      { userId: "b", name: "b", roleId: "10", alive: true, pet: "pet_goat" },
      { userId: "c", name: "c", roleId: "10", alive: true, pet: "pet_cat" }, // another kind: never meets a goat
      { userId: "d", name: "d", roleId: "10", alive: false, pet: "pet_goat" }, // dead: its goat stays by the body
      { userId: "far", name: "far", roleId: "10", alive: true }, // out of view: told nothing
    ],
    chores: [],
    progress: { done: 0, total: 0 },
  });
  sim.stop();
  const got = {};
  for (const [id, p] of sim.players) {
    [p.x, p.y] = at[id];
    got[id] = [];
    p.socket = { emit: (e, d) => e === "petMeet" && got[id].push(d), volatile: { emit: () => {} } };
  }
  const roll = Math.random;
  try {
    Math.random = () => 0.68; // the meeting happens, and it's a fight
    sim.tick(1000);
    const meet = { a: sim.players.get("a").idx, b: sim.players.get("b").idx, k: "fight" };
    for (const id of ["a", "b", "c", "d"]) assert.deepEqual(got[id], [meet], id);
    assert.deepEqual(got.far, []);
    // Busy, then resting as a pair: no second meeting soon after.
    sim.tick(2000);
    sim.tick(20000);
    assert.equal(got.a.length, 1);
    sim.tick(40000);
    assert.equal(got.a.length, 2);
    // Outside the walk, nothing.
    sim.match.phase = "discussion";
    sim.tick(90000);
    assert.equal(got.a.length, 2);
  } finally {
    Math.random = roll;
  }
});
