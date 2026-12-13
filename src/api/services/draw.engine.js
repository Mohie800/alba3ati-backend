// Draw rules (plans/store-draws.md). Pure: no DB, randomness passed in.

const RATES = { legendary: 0.02, rare: 0.13 };
const SOFT_STEP = 0.08; // added to the legendary chance per draw past the soft pity
const RARE_EVERY = 10; // a rare or better at least every 10 draws
const COIN_PRICE = 100; // coins per draw when paying without cards
const MAX_STARS = 5;
const DUP_SCRAP = { common: 5, rare: 20, legendary: 100 }; // legendary only after ★5
const DRAW_TYPES = ["frame", "nameColor", "profilePicture"];
const OWNED_FIELD = { frame: "ownedFrames", nameColor: "ownedNameColors", profilePicture: "ownedProfilePictures" };

const BANNERS = {
  standard: { key: "standard", card: "standard", soft: 30, hard: 40, tenCost: 10, limit: null },
  // New players: 20 draws in all, the 10-draw costs 8, a legendary by the 20th, the featured rare by the 10th.
  beginner: { key: "beginner", card: "beginner", soft: 14, hard: 20, tenCost: 8, limit: 20, featured: "gradient_royal" },
};

const WELCOME_CARDS = 10;
const SCRAP_SHOP = { price: 50, perMonth: 5 };

const legendaryChance = (n, b) => {
  if (n >= b.hard) return 1;
  if (n >= b.soft) return Math.min(1, RATES.legendary + (n - b.soft + 1) * SOFT_STEP);
  return RATES.legendary;
};

// Average draws to a legendary on a banner, with soft and hard pity.
function expectedDraws(b) {
  let reach = 1;
  let e = 0;
  for (let n = 1; n <= b.hard; n++) {
    e += reach;
    reach *= 1 - legendaryChance(n, b);
  }
  return e;
}

const costOf = (b, count) => (count === 10 ? b.tenCost : count);

// pools: { legendary: [{itemId,type}], rare: [...], common: [...] }
// state: { pity, rarePity, beginnerLeft, featuredGiven, owned: Set<itemId>, stars: {itemId: n} }
// Returns { results, state } with a new state; the input is not changed.
function roll({ banner, count, pools, state, rng }) {
  const b = BANNERS[banner];
  let pity = state.pity || 0;
  let rarePity = state.rarePity || 0;
  let featuredGiven = !!state.featuredGiven;
  const owned = new Set(state.owned);
  const stars = { ...state.stars };
  const drawsBefore = b.limit ? b.limit - state.beginnerLeft : 0;
  const results = [];

  const pickFrom = (tier) => {
    for (const t of [tier, "rare", "common", "legendary"]) {
      const pool = pools[t] || [];
      if (pool.length) return pool[Math.floor(rng() * pool.length)];
    }
    throw new Error("empty draw pool");
  };

  for (let i = 0; i < count; i++) {
    const r = rng();
    const pL = legendaryChance(pity + 1, b);
    let tier;
    if (r < pL) tier = "legendary";
    else if (rarePity + 1 >= RARE_EVERY || r < pL + RATES.rare) tier = "rare";
    else tier = "common";

    let item = pickFrom(tier);
    // Starter banner: its featured rare by the 10th draw, unless a legendary lands there.
    const nth = drawsBefore + i + 1;
    if (b.featured && !featuredGiven && nth === 10 && tier !== "legendary") {
      const f = (pools.rare || []).find((x) => x.itemId === b.featured);
      if (f) {
        item = f;
        tier = "rare";
      }
    }
    if (b.featured && item.itemId === b.featured) featuredGiven = true;

    if (tier === "legendary") {
      pity = 0;
      rarePity = 0;
    } else {
      pity++;
      rarePity = tier === "rare" ? 0 : rarePity + 1;
    }

    const res = { itemId: item.itemId, type: item.type, rarity: tier, isNew: false, star: 0, scrap: 0 };
    if (!owned.has(item.itemId)) {
      owned.add(item.itemId);
      res.isNew = true;
    } else if (tier === "legendary" && (stars[item.itemId] || 0) < MAX_STARS) {
      stars[item.itemId] = (stars[item.itemId] || 0) + 1;
      res.star = stars[item.itemId];
    } else {
      res.scrap = DUP_SCRAP[tier];
    }
    results.push(res);
  }

  return {
    results,
    state: {
      pity,
      rarePity,
      beginnerLeft: b.limit ? state.beginnerLeft - count : state.beginnerLeft,
      featuredGiven,
      owned,
      stars,
    },
  };
}

// Shop items → pools by rarity (profile items only for now).
function poolsFrom(items) {
  const pools = { legendary: [], rare: [], common: [] };
  for (const it of items) {
    if (!it.isActive || !DRAW_TYPES.includes(it.type) || !pools[it.rarity]) continue;
    pools[it.rarity].push({ itemId: it.itemId, type: it.type });
  }
  return pools;
}

module.exports = {
  BANNERS,
  RATES,
  SOFT_STEP,
  RARE_EVERY,
  COIN_PRICE,
  MAX_STARS,
  DUP_SCRAP,
  DRAW_TYPES,
  OWNED_FIELD,
  WELCOME_CARDS,
  SCRAP_SHOP,
  legendaryChance,
  expectedDraws,
  costOf,
  roll,
  poolsFrom,
};
