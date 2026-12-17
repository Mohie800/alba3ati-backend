const crypto = require("crypto");
const User = require("../models/user.model");
const ShopItem = require("../models/shopItem.model");
const AppSettings = require("../models/appSettings.model");
const CoinTransaction = require("../models/coinTransaction.model");
const DrawRecord = require("../models/drawRecord.model");
const E = require("../services/draw.engine");

const rng = () => crypto.randomInt(0, 2 ** 32) / 2 ** 32;
const DRAW_FIELDS = "coins draws itemStars ownedFrames ownedNameColors ownedProfilePictures";

let poolCache = null;
let poolAt = 0;
async function pools(banner) {
  if (!poolCache || Date.now() - poolAt > 60 * 1000) {
    const items = await ShopItem.find({ isActive: true }).select("itemId type rarity isActive drawBanner").lean();
    poolCache = Object.fromEntries(Object.keys(E.BANNERS).map((k) => [k, E.poolsFrom(items, k)]));
    poolAt = Date.now();
  }
  return poolCache[banner];
}

const monthKey = (d = new Date()) => d.toISOString().slice(0, 7);
const nextMonth = (d = new Date()) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));

// A user's draw fields with defaults filled in (older accounts have none).
function drawsOf(user) {
  const d = user.draws || {};
  return {
    cards: { standard: d.cards?.standard || 0, beginner: d.cards?.beginner || 0 },
    scrap: d.scrap || 0,
    pity: { standard: d.pity?.standard || 0, beginner: d.pity?.beginner || 0 },
    rarePity: { standard: d.rarePity?.standard || 0, beginner: d.rarePity?.beginner || 0 },
    beginnerDone: d.beginnerDone ?? 20 - (d.beginnerLeft ?? 20),
    firstCoinUsed: !!d.firstCoinUsed,
    featuredGiven: !!d.featuredGiven,
    giftClaimed: !!d.starterGiftClaimed,
    shopBought: d.shopMonth === monthKey() ? d.shopBought || 0 : 0,
    seq: d.seq || 0,
  };
}

const starsOf = (user) => (user.itemStars instanceof Map ? Object.fromEntries(user.itemStars) : user.itemStars || {});

// A banner's closing time, if it has one; a closed banner is left out of the state.
const endsAtOf = (b, ds) => (b.key === "beginner" && ds?.starterEndsAt ? new Date(ds.starterEndsAt) : null);
const isOpen = (b, ds) => {
  const end = endsAtOf(b, ds);
  return !end || end > new Date();
};

function stateOf(user, ds) {
  const d = drawsOf(user);
  return {
    enabled: !!ds?.enabled,
    coins: user.coins || 0,
    cards: d.cards,
    scrap: d.scrap,
    giftAvailable: !!ds?.giftEnabled && !d.giftClaimed && isOpen(E.BANNERS[E.WELCOME_CARD], ds),
    welcomeCards: E.WELCOME_CARDS,
    welcomeCard: E.WELCOME_CARD,
    banners: Object.values(E.BANNERS)
      .filter((b) => isOpen(b, ds))
      .map((b) => ({
        key: b.key,
        card: b.card,
        soft: b.soft,
        hard: b.hard,
        tenCost: b.tenCost,
        coinPrice: b.coinPrice ?? E.COIN_PRICE,
        firstCoinPrice: b.firstCoinPrice != null && !d.firstCoinUsed ? b.firstCoinPrice : null,
        endsAt: endsAtOf(b, ds),
        limit: b.limit,
        left: null,
        pity: d.pity[b.key],
        rarePity: d.rarePity[b.key],
        averageToLegendary: Math.round(E.expectedDraws(b)),
      })),
    odds: { legendary: E.RATES.legendary, rare: E.RATES.rare, common: 1 - E.RATES.legendary - E.RATES.rare, rareEvery: E.RARE_EVERY },
    scrapShop: { price: E.SCRAP_SHOP.price, perMonth: E.SCRAP_SHOP.perMonth, bought: d.shopBought, resetsAt: nextMonth() },
    itemStars: starsOf(user),
  };
}

const drawSettings = async () => (await AppSettings.getSettings()).draws || {};
const fail = (res, status, error, extra = {}) => res.status(status).json({ success: false, error, ...extra });

exports.getState = async (req, res) => {
  try {
    const user = await User.findById(req.params.userId).select(DRAW_FIELDS).lean();
    if (!user) return fail(res, 404, "not_found");
    res.json({ success: true, data: stateOf(user, await drawSettings()) });
  } catch (err) {
    console.error("[draws] state:", err);
    fail(res, 500, "server_error");
  }
};

// POST { userId, banner: "standard"|"beginner", count: 1|10, pay: "cards"|"coins" }
exports.draw = async (req, res) => {
  try {
    const { userId, banner, count, pay } = req.body;
    const b = E.BANNERS[banner];
    if (!b || ![1, 10].includes(count) || !["cards", "coins"].includes(pay)) return fail(res, 400, "bad_request");
    const ds = await drawSettings();
    if (!ds.enabled) return fail(res, 403, "draws_closed");
    if (!isOpen(b, ds)) return fail(res, 400, "banner_ended");
    const cost = E.costOf(b, count);
    const poolsNow = await pools(b.key);

    // Optimistic: compute from the current state, save only if no other draw got in between.
    for (let attempt = 0; attempt < 3; attempt++) {
      const user = await User.findById(userId).select(DRAW_FIELDS).lean();
      if (!user) return fail(res, 404, "not_found");
      const d = drawsOf(user);
      const firstUsed = b.key === "beginner" ? d.firstCoinUsed : true;
      const price = E.coinPriceOf(b, count, firstUsed);
      const firstPrice = pay === "coins" && !firstUsed && count === 1 && b.firstCoinPrice != null;
      if (pay === "cards" && d.cards[b.card] < cost) return fail(res, 400, "not_enough_cards", { have: d.cards[b.card], need: cost });
      if (pay === "coins" && (user.coins || 0) < price) return fail(res, 400, "not_enough_coins", { have: user.coins || 0, need: price });

      const owned = new Set([...(user.ownedFrames || []), ...(user.ownedNameColors || []), ...(user.ownedProfilePictures || [])]);
      const stars = starsOf(user);
      const { results, state } = E.roll({
        banner: b.key,
        count,
        pools: poolsNow,
        state: { pity: d.pity[b.key], rarePity: d.rarePity[b.key], done: b.key === "beginner" ? d.beginnerDone : 0, featuredGiven: d.featuredGiven, owned, stars },
        rng,
      });

      const filter = { _id: userId, "draws.seq": d.seq === 0 ? { $in: [0, null] } : d.seq };
      const inc = { "draws.seq": 1, "draws.scrap": results.reduce((n, r) => n + r.scrap, 0) };
      if (pay === "cards") {
        filter[`draws.cards.${b.card}`] = { $gte: cost };
        inc[`draws.cards.${b.card}`] = -cost;
      } else {
        filter.coins = { $gte: price };
        inc.coins = -price;
      }
      const set = {
        [`draws.pity.${b.key}`]: state.pity,
        [`draws.rarePity.${b.key}`]: state.rarePity,
        "draws.featuredGiven": state.featuredGiven,
      };
      if (b.key === "beginner") set["draws.beginnerDone"] = state.done;
      if (firstPrice) {
        filter["draws.firstCoinUsed"] = { $ne: true };
        set["draws.firstCoinUsed"] = true;
      }
      for (const r of results) if (r.star) set[`itemStars.${r.itemId}`] = r.star;
      const addToSet = {};
      for (const r of results) {
        if (!r.isNew) continue;
        const field = E.OWNED_FIELD[r.type];
        (addToSet[field] = addToSet[field] || { $each: [] }).$each.push(r.itemId);
      }

      const updated = await User.findOneAndUpdate(
        filter,
        { $inc: inc, $set: set, ...(Object.keys(addToSet).length ? { $addToSet: addToSet } : {}) },
        { new: true, projection: DRAW_FIELDS },
      ).lean();
      if (!updated) continue; // another draw or a spend got in first: read again

      if (pay === "coins") {
        await CoinTransaction.create({ user: userId, amount: -price, balance: updated.coins, type: "draw", meta: { banner: b.key, count, ...(firstPrice ? { first: true } : {}) } });
      }
      await DrawRecord.insertMany(
        results.map((r) => ({ user: userId, banner: b.key, itemId: r.itemId, rarity: r.rarity, newItem: r.isNew, star: r.star, scrap: r.scrap })),
      );
      console.info(`[draws] user=${userId} banner=${b.key} n=${count} pay=${pay} got=${results.map((r) => r.rarity[0]).join("")}`);
      return res.json({ success: true, data: { results, state: stateOf(updated, ds) } });
    }
    fail(res, 409, "busy");
  } catch (err) {
    console.error("[draws] draw:", err);
    fail(res, 500, "server_error");
  }
};

// POST { userId }: the one-time welcome cards.
exports.claimGift = async (req, res) => {
  try {
    const ds = await drawSettings();
    if (!ds.enabled) return fail(res, 403, "draws_closed");
    if (!isOpen(E.BANNERS[E.WELCOME_CARD], ds)) return fail(res, 400, "banner_ended");
    // Gift switched off: already_claimed makes the app close the gift modal quietly.
    if (!ds.giftEnabled) return fail(res, 400, "already_claimed");
    const updated = await User.findOneAndUpdate(
      { _id: req.body.userId, "draws.starterGiftClaimed": { $ne: true } },
      { $set: { "draws.starterGiftClaimed": true }, $inc: { [`draws.cards.${E.WELCOME_CARD}`]: E.WELCOME_CARDS } },
      { new: true, projection: DRAW_FIELDS },
    ).lean();
    if (!updated) {
      const exists = await User.exists({ _id: req.body.userId });
      return fail(res, exists ? 400 : 404, exists ? "already_claimed" : "not_found");
    }
    res.json({ success: true, data: { cards: E.WELCOME_CARDS, state: stateOf(updated, ds) } });
  } catch (err) {
    console.error("[draws] gift:", err);
    fail(res, 500, "server_error");
  }
};

// POST { userId }: دكان الخرد, one permanent card for خردة, a few a month.
exports.buyScrapCard = async (req, res) => {
  try {
    const ds = await drawSettings();
    if (!ds.enabled) return fail(res, 403, "draws_closed");
    const { userId } = req.body;
    const { price, perMonth } = E.SCRAP_SHOP;
    const month = monthKey();
    const opts = { new: true, projection: DRAW_FIELDS };
    // Same month: count up to the limit. New month: start the count again.
    let updated = await User.findOneAndUpdate(
      { _id: userId, "draws.shopMonth": month, "draws.shopBought": { $lt: perMonth }, "draws.scrap": { $gte: price } },
      { $inc: { "draws.shopBought": 1, "draws.scrap": -price, "draws.cards.standard": 1 } },
      opts,
    ).lean();
    if (!updated) {
      updated = await User.findOneAndUpdate(
        { _id: userId, "draws.shopMonth": { $ne: month }, "draws.scrap": { $gte: price } },
        { $set: { "draws.shopMonth": month, "draws.shopBought": 1 }, $inc: { "draws.scrap": -price, "draws.cards.standard": 1 } },
        opts,
      ).lean();
    }
    if (!updated) {
      const user = await User.findById(userId).select(DRAW_FIELDS).lean();
      if (!user) return fail(res, 404, "not_found");
      const d = drawsOf(user);
      if (d.shopBought >= perMonth) return fail(res, 400, "monthly_limit", { resetsAt: nextMonth() });
      return fail(res, 400, "not_enough_scrap", { have: d.scrap, need: price });
    }
    res.json({ success: true, data: { state: stateOf(updated, ds) } });
  } catch (err) {
    console.error("[draws] scrap shop:", err);
    fail(res, 500, "server_error");
  }
};

exports.getHistory = async (req, res) => {
  try {
    const items = await DrawRecord.find({ user: req.params.userId })
      .sort({ createdAt: -1 })
      .limit(60)
      .select("-_id banner itemId rarity newItem star scrap createdAt")
      .lean();
    res.json({ success: true, data: { items } });
  } catch (err) {
    console.error("[draws] history:", err);
    fail(res, 500, "server_error");
  }
};
