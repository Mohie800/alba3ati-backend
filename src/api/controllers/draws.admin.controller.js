const mongoose = require("mongoose");
const User = require("../models/user.model");
const DrawRecord = require("../models/drawRecord.model");
const CoinTransaction = require("../models/coinTransaction.model");
const E = require("../services/draw.engine");

const EARN_TYPES = ["game_complete", "game_win", "ad_reward", "referral_bonus", "weekly_reward", "level_up"];
const oid = (id) => new mongoose.Types.ObjectId(id);
const fail = (res, status, message) => res.status(status).json({ success: false, message });

// GET /admin/players/:id/draws
exports.getPlayerDraws = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return fail(res, 400, "Bad id");
    const user = await User.findById(req.params.id).select("draws itemStars").lean();
    if (!user) return fail(res, 404, "Player not found");
    const d = user.draws || {};
    const month = new Date().toISOString().slice(0, 7);
    const recent = await DrawRecord.find({ user: req.params.id })
      .sort({ createdAt: -1 })
      .limit(30)
      .select("-_id banner itemId rarity newItem star scrap createdAt")
      .lean();
    const total = await DrawRecord.countDocuments({ user: req.params.id });
    res.json({
      success: true,
      data: {
        cards: { standard: d.cards?.standard || 0, beginner: d.cards?.beginner || 0 },
        scrap: d.scrap || 0,
        pity: { standard: d.pity?.standard || 0, beginner: d.pity?.beginner || 0 },
        hard: { standard: E.BANNERS.standard.hard, beginner: E.BANNERS.beginner.hard },
        beginnerDone: d.beginnerDone ?? 20 - (d.beginnerLeft ?? 20),
        firstCoinUsed: !!d.firstCoinUsed,
        giftClaimed: !!d.giftClaimed,
        starterGiftClaimed: !!d.starterGiftClaimed,
        shopBoughtThisMonth: d.shopMonth === month ? d.shopBought || 0 : 0,
        stars: user.itemStars || {},
        totalDraws: total,
        recent,
      },
    });
  } catch (err) {
    console.error("[draws admin] player:", err);
    fail(res, 500, "Server error");
  }
};

// POST /admin/players/:id/draw-cards { card: "standard"|"beginner", count: int (negative takes), reason }
exports.grantCards = async (req, res) => {
  try {
    const { card, reason } = req.body;
    let count = Math.trunc(Number(req.body.count));
    if (!E.BANNERS[card] || !count || Math.abs(count) > 1000) return fail(res, 400, "card and a non-zero count are required");
    if (!mongoose.isValidObjectId(req.params.id)) return fail(res, 400, "Bad id");
    const field = `draws.cards.${card}`;
    let user = await User.findByIdAndUpdate(req.params.id, { $inc: { [field]: count } }, { new: true, projection: "coins draws" });
    if (!user) return fail(res, 404, "Player not found");
    const left = user.draws?.cards?.[card] || 0;
    if (left < 0) {
      count -= left; // only what they had was taken
      user = await User.findByIdAndUpdate(req.params.id, { $set: { [field]: 0 } }, { new: true, projection: "coins draws" });
    }
    if (!count) return fail(res, 400, "This player has no such cards to take");
    // Logged with the coin history so the player page shows who got what.
    await CoinTransaction.create({
      user: req.params.id,
      amount: 0,
      balance: user.coins || 0,
      type: "admin_adjust",
      meta: { cards: { [card]: count }, reason: reason || null, admin: req.admin?.id || null },
    });
    res.json({ success: true, data: { cards: user.draws?.cards || {}, count } });
  } catch (err) {
    console.error("[draws admin] grant:", err);
    fail(res, 500, "Server error");
  }
};

// GET /admin/draw-stats?days=14
exports.getDrawStats = async (req, res) => {
  try {
    const days = Math.min(90, Math.max(1, Number(req.query.days) || 14));
    const since = new Date(Date.now() - days * 86400000);
    const tz = "Africa/Khartoum";

    const [perDay, byRarity, topItems, players, coinsSpent, coinsEarned, gifts, shopMonth, allTime] = await Promise.all([
      DrawRecord.aggregate([
        { $match: { createdAt: { $gte: since } } },
        { $group: { _id: { $dateToString: { format: "%Y-%m-%d", date: "$createdAt", timezone: tz } }, draws: { $sum: 1 }, players: { $addToSet: "$user" } } },
        { $project: { _id: 0, day: "$_id", draws: 1, players: { $size: "$players" } } },
        { $sort: { day: 1 } },
      ]),
      DrawRecord.aggregate([
        { $match: { createdAt: { $gte: since } } },
        { $group: { _id: { banner: "$banner", rarity: "$rarity" }, n: { $sum: 1 } } },
      ]),
      DrawRecord.aggregate([
        { $match: { createdAt: { $gte: since } } },
        { $group: { _id: "$itemId", n: { $sum: 1 }, rarity: { $first: "$rarity" } } },
        { $sort: { n: -1 } },
        { $limit: 10 },
        { $project: { _id: 0, itemId: "$_id", n: 1, rarity: 1 } },
      ]),
      DrawRecord.distinct("user", { createdAt: { $gte: since } }),
      CoinTransaction.aggregate([
        { $match: { type: "draw", createdAt: { $gte: since } } },
        { $group: { _id: null, coins: { $sum: { $abs: "$amount" } } } },
      ]),
      CoinTransaction.aggregate([
        { $match: { type: { $in: EARN_TYPES }, createdAt: { $gte: since } } },
        { $group: { _id: null, coins: { $sum: "$amount" } } },
      ]),
      User.countDocuments({ "draws.starterGiftClaimed": true }),
      User.aggregate([
        { $match: { "draws.shopMonth": new Date().toISOString().slice(0, 7) } },
        { $group: { _id: null, cards: { $sum: "$draws.shopBought" }, players: { $sum: 1 } } },
      ]),
      DrawRecord.estimatedDocumentCount(),
    ]);

    // Observed vs expected rates per banner. Expected legendary rate = 1 / average draws to one.
    const banners = Object.values(E.BANNERS).map((b) => {
      const n = { legendary: 0, rare: 0, common: 0 };
      for (const r of byRarity) if (r._id.banner === b.key) n[r._id.rarity] = r.n;
      const total = n.legendary + n.rare + n.common;
      return {
        key: b.key,
        draws: total,
        counts: n,
        legendaryRate: total ? n.legendary / total : 0,
        expectedLegendaryRate: 1 / E.expectedDraws(b),
        rareOrBetterRate: total ? (n.legendary + n.rare) / total : 0,
      };
    });

    res.json({
      success: true,
      data: {
        days,
        allTimeDraws: allTime,
        draws: perDay.reduce((s, d) => s + d.draws, 0),
        players: players.length,
        coinsSpent: coinsSpent[0]?.coins || 0,
        coinsEarned: coinsEarned[0]?.coins || 0,
        giftsClaimed: gifts,
        scrapShopThisMonth: { cards: shopMonth[0]?.cards || 0, players: shopMonth[0]?.players || 0 },
        perDay,
        banners,
        topItems,
      },
    });
  } catch (err) {
    console.error("[draws admin] stats:", err);
    fail(res, 500, "Server error");
  }
};
