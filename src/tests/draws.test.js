const test = require("node:test");
const assert = require("node:assert");
const E = require("../api/services/draw.engine");

// Seeded RNG so failures repeat.
const seeded = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const mk = (rarity, n, type = "frame") => Array.from({ length: n }, (_, i) => ({ itemId: `${rarity}${i}`, type }));
const POOLS = { legendary: mk("L", 8), rare: [{ itemId: "gradient_royal", type: "frame" }, ...mk("R", 5)], common: mk("C", 6, "nameColor") };
const fresh = (extra = {}) => ({ pity: 0, rarePity: 0, done: 0, featuredGiven: false, owned: new Set(), stars: {}, ...extra });

function simulate(banner, draws, seed) {
  const rng = seeded(seed);
  let state = fresh();
  const all = [];
  for (let i = 0; i < draws / 10; i++) {
    const out = E.roll({ banner, count: 10, pools: POOLS, state, rng });
    all.push(...out.results);
    state = { ...out.state, owned: new Set(), stars: {} }; // keep pity, ignore duplicates
  }
  return all;
}

test("standard banner: a legendary by the 40th draw, a rare or better every 10, about 1 in 24 on average", () => {
  const all = simulate("standard", 200000, 1);
  let sinceL = 0, sinceR = 0, maxL = 0, maxR = 0, legendaries = 0;
  for (const r of all) {
    sinceL++;
    sinceR++;
    if (r.rarity === "legendary") {
      legendaries++;
      maxL = Math.max(maxL, sinceL);
      sinceL = 0;
    }
    if (r.rarity !== "common") {
      maxR = Math.max(maxR, sinceR);
      sinceR = 0;
    }
  }
  assert.ok(maxL <= 40, `longest wait for a legendary: ${maxL}`);
  assert.ok(maxR <= 10, `longest wait for a rare: ${maxR}`);
  const avg = all.length / legendaries;
  const expected = E.expectedDraws(E.BANNERS.standard);
  assert.ok(Math.abs(avg - expected) < 0.6, `average ${avg.toFixed(2)} vs expected ${expected.toFixed(2)}`);
  assert.ok(expected > 22 && expected < 27, `expected ${expected}`);
});

test("before soft pity the rates are 2% legendary and about 13% rare", () => {
  const rng = seeded(7);
  const n = 200000;
  let L = 0, R = 0;
  for (let i = 0; i < n; i++) {
    const { results } = E.roll({ banner: "standard", count: 1, pools: POOLS, state: fresh(), rng });
    if (results[0].rarity === "legendary") L++;
    else if (results[0].rarity === "rare") R++;
  }
  assert.ok(Math.abs(L / n - 0.02) < 0.002, `legendary ${L / n}`);
  assert.ok(Math.abs(R / n - 0.13) < 0.005, `rare ${R / n}`);
});

test("starter banner: the first 20 draws give a legendary and the featured rare by the 10th, singles or tens", () => {
  for (let seed = 1; seed <= 300; seed++) {
    const rng = seeded(seed);
    let state = fresh();
    const got = [];
    const plan = seed % 2 ? [10, 10] : Array(20).fill(1);
    for (const count of plan) {
      const out = E.roll({ banner: "beginner", count, pools: POOLS, state, rng });
      got.push(...out.results);
      state = out.state;
    }
    assert.strictEqual(state.done, 20);
    assert.ok(got.some((r) => r.rarity === "legendary"), `seed ${seed}: no legendary in 20`);
    const firstTen = got.slice(0, 10).map((r) => r.itemId);
    assert.ok(firstTen.includes("gradient_royal") || got[9].rarity === "legendary", `seed ${seed}: no featured rare by the 10th`);
  }
});

test("duplicates: legendaries add stars up to 5 then give 100 scrap; rares 20, commons 5", () => {
  const one = (itemId, type, rarity) => ({ legendary: [], rare: [], common: [], [rarity]: [{ itemId, type }] });
  const always = () => 0; // r = 0: legendary every time
  let state = fresh({ owned: new Set(["L0"]) });
  const stars = [];
  for (let i = 0; i < 7; i++) {
    const out = E.roll({ banner: "standard", count: 1, pools: one("L0", "frame", "legendary"), state, rng: always });
    stars.push(out.results[0].star || `+${out.results[0].scrap}`);
    state = out.state;
  }
  assert.deepStrictEqual(stars, [1, 2, 3, 4, 5, "+100", "+100"]);

  const rareRng = () => 0.1; // between 2% and 15%: rare
  const r = E.roll({ banner: "standard", count: 1, pools: one("R0", "frame", "rare"), state: fresh({ owned: new Set(["R0"]) }), rng: rareRng });
  assert.deepStrictEqual([r.results[0].isNew, r.results[0].scrap], [false, 20]);

  const commonRng = () => 0.9;
  const c = E.roll({ banner: "standard", count: 2, pools: one("C0", "nameColor", "common"), state: fresh(), rng: commonRng });
  assert.deepStrictEqual(c.results.map((x) => [x.isNew, x.scrap]), [[true, 0], [false, 5]]);
  assert.ok(c.state.owned.has("C0"));
});

test("pools hold only active profile items, by rarity", () => {
  const pools = E.poolsFrom([
    { itemId: "a", type: "frame", rarity: "legendary", isActive: true },
    { itemId: "b", type: "nameColor", rarity: "rare", isActive: true },
    { itemId: "c", type: "frame", rarity: "common", isActive: false },
    { itemId: "d", type: "lantern", rarity: "common", isActive: true },
  ]);
  assert.deepStrictEqual(pools, { legendary: [{ itemId: "a", type: "frame" }], rare: [{ itemId: "b", type: "nameColor" }], common: [] });
});

test("an item pinned to the starter banner drops only there", () => {
  const items = [
    { itemId: "old", type: "frame", rarity: "common", isActive: true },
    { itemId: "night", type: "frame", rarity: "common", isActive: true, drawBanner: "beginner" },
  ];
  assert.deepStrictEqual(E.poolsFrom(items, "standard").common.map((x) => x.itemId), ["old"]);
  assert.deepStrictEqual(E.poolsFrom(items, "beginner").common.map((x) => x.itemId), ["old", "night"]);
});

test("starter coin prices: first single draw 10, then 60 a draw, 600 for ten; standard stays 100", () => {
  const b = E.BANNERS.beginner;
  assert.deepStrictEqual([E.coinPriceOf(b, 1, false), E.coinPriceOf(b, 1, true), E.coinPriceOf(b, 10, false)], [10, 60, 600]);
  const s = E.BANNERS.standard;
  assert.deepStrictEqual([E.coinPriceOf(s, 1, false), E.coinPriceOf(s, 10, false)], [100, 1000]);
  assert.strictEqual(b.limit, null);
});

test("starter banner keeps going past 20 draws, featured rare still by the 10th counted across calls", () => {
  const rng = seeded(7);
  let state = fresh({ done: 25 });
  const out = E.roll({ banner: "beginner", count: 10, pools: POOLS, state, rng });
  assert.strictEqual(out.results.length, 10);
  assert.strictEqual(out.state.done, 35);
  const nine = E.roll({ banner: "beginner", count: 1, pools: POOLS, state: fresh({ done: 9 }), rng: () => 0.9 });
  assert.strictEqual(nine.results[0].itemId, "gradient_royal");
});
