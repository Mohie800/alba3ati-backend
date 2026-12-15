process.env.HELLA_PACKS_DIR = require("path").join(__dirname, "no-such-packs");
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");

const stub = (rel, exports) => {
  const file = require.resolve(path.join(__dirname, "..", rel));
  require.cache[file] = { id: file, filename: file, loaded: true, exports };
};
const query = (v) => Object.assign(Promise.resolve(v), { lean: () => query(v), select: () => query(v) });

const HOUR = 3600 * 1000;
const items = [{ itemId: "pet_goat", type: "hellaPet", name: "غنماية", rarity: "common" }];
const users = new Map();
let settings;
const pushes = [];

stub("api/models/appSettings.model", {
  getSettings: async () => settings,
  clearCache: () => {},
  updateOne: async (filter, update) => {
    const [[key, cond]] = Object.entries(filter);
    const field = key.split(".")[1];
    const have = settings.petPromo[field];
    if (have && new Date(have).getTime() === new Date(cond.$ne).getTime()) return { modifiedCount: 0 };
    settings.petPromo[field] = update.$set[key];
    return { modifiedCount: 1 };
  },
});
stub("api/models/shopItem.model", {
  find: ({ itemId }) => query(items.filter((i) => itemId.$in.includes(i.itemId))),
  findOne: ({ itemId }) => query(items.find((i) => i.itemId === itemId) || null),
});
stub("api/models/user.model", {
  findById: (id) => query(users.get(id) || null),
  exists: async ({ _id }) => users.has(_id),
  findOneAndUpdate: (filter, update) => {
    const u = users.get(filter._id);
    if (!u || (filter.ownedHellaItems && !u.ownedHellaItems.includes(filter.ownedHellaItems))) return query(null);
    for (const [k, v] of Object.entries(update.$set)) u.hellaLoadout[k.split(".")[1]] = v;
    return query(u);
  },
  updateMany: async (filter) => {
    let n = 0;
    for (const u of users.values()) {
      if (u.hellaLoadout.pet === filter["hellaLoadout.pet"] && !u.ownedHellaItems.includes(filter.ownedHellaItems.$ne)) {
        u.hellaLoadout.pet = null;
        n++;
      }
    }
    return { modifiedCount: n };
  },
});
stub("api/models/coinTransaction.model", { create: async () => {} });
stub("api/services/pushNotification.service", { sendPushNotification: async (n) => pushes.push(n) });

const shop = require("../api/controllers/shop.controller");
const { runPetPromo } = require("../api/services/petPromo.service");

async function call(handler, req) {
  const res = { statusCode: 200 };
  res.status = (c) => ((res.statusCode = c), res);
  res.json = (b) => ((res.body = b), res);
  await handler({ params: {}, query: {}, body: {}, ...req }, res);
  return res;
}

function setup(startsAt, endsAt) {
  settings = { petPromo: { itemId: "pet_goat", startsAt, endsAt, pushedFor: null, clearedFor: null } };
  users.clear();
  users.set("a", { _id: "a", ownedHellaItems: [], hellaLoadout: { pet: null } });
  users.set("b", { _id: "b", ownedHellaItems: ["pet_goat"], hellaLoadout: { pet: "pet_goat" } });
  pushes.length = 0;
}

test("during the promo every player has the goat lent, and can wear it", async () => {
  const end = new Date(Date.now() + HOUR);
  setup(new Date(Date.now() - HOUR), end);
  const d = (await call(shop.getOwned, { params: { userId: "a" } })).body.data;
  assert.deepEqual(d.hellaItems.map((i) => [i.itemId, i.promoUntil]), [["pet_goat", end]]);
  assert.deepEqual(d.ownedHellaItems, []);
  const owner = (await call(shop.getOwned, { params: { userId: "b" } })).body.data;
  assert.equal(owner.hellaItems[0].promoUntil, undefined);
  const eq = await call(shop.equipHella, { params: { userId: "a" }, body: { slot: "pet", itemId: "pet_goat" } });
  assert.equal(eq.body.success, true);
  assert.equal(users.get("a").hellaLoadout.pet, "pet_goat");
});

test("before and after the window the goat is not lent", async () => {
  setup(new Date(Date.now() + HOUR), new Date(Date.now() + 25 * HOUR));
  assert.deepEqual((await call(shop.getOwned, { params: { userId: "a" } })).body.data.hellaItems, []);
  const eq = await call(shop.equipHella, { params: { userId: "a" }, body: { slot: "pet", itemId: "pet_goat" } });
  assert.equal(eq.body.error, "not_owned");
});

test("the start pushes once; the end takes the goat off players who don't own it", async () => {
  const start = Date.now() - HOUR;
  const end = Date.now() + HOUR;
  setup(new Date(start), new Date(end));
  users.get("a").hellaLoadout.pet = "pet_goat";
  await runPetPromo(start + 1000);
  await runPetPromo(start + 2000);
  assert.equal(pushes.length, 1);
  assert.equal(users.get("a").hellaLoadout.pet, "pet_goat");

  await runPetPromo(end + 1000);
  await runPetPromo(end + 2000);
  assert.equal(users.get("a").hellaLoadout.pet, null);
  assert.equal(users.get("b").hellaLoadout.pet, "pet_goat");
  assert.equal(pushes.length, 1);
});

test("a promo that ended while the server was down clears without a push", async () => {
  setup(new Date(Date.now() - 30 * HOUR), new Date(Date.now() - 6 * HOUR));
  users.get("a").hellaLoadout.pet = "pet_goat";
  await runPetPromo();
  assert.equal(pushes.length, 0);
  assert.equal(users.get("a").hellaLoadout.pet, null);
});
