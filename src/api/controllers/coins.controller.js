const User = require("../models/user.model");
const CoinTransaction = require("../models/coinTransaction.model");
const AppSettings = require("../models/appSettings.model");
const AdRewardCounter = require("../models/adRewardCounter.model");
const AdRewardGrant = require("../models/adRewardGrant.model");
const mongoose = require("mongoose");
const { verifySsvQuery } = require("../services/admobSsv.service");

exports.getBalance = async (req, res) => {
  try {
    const user = await User.findById(req.params.userId).select("coins xp");
    if (!user) {
      return res.status(404).json({ success: false, message: "User not found" });
    }

    const settings = await AppSettings.getSettings();
    const maxAdsPerDay = settings.coinRewards?.maxAdsPerDay || 5;
    const adReward = settings.coinRewards?.adReward || 15;
    const gameComplete = settings.coinRewards?.gameComplete || 10;
    const gameWin = settings.coinRewards?.gameWin || 20;

    const today = new Date().toISOString().slice(0, 10);
    const counter = await AdRewardCounter.findOne({
      user: req.params.userId,
      date: today,
    });
    const adsWatchedToday = counter?.count || 0;

    res.json({
      success: true,
      data: { coins: user.coins, xp: user.xp || 0, adsWatchedToday, maxAdsPerDay, adReward, gameComplete, gameWin },
    });
  } catch (err) {
    res.status(500).json({ success: false, message: "Server error" });
  }
};

exports.getHistory = async (req, res) => {
  try {
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 20;
    const skip = (page - 1) * limit;

    const [transactions, total] = await Promise.all([
      CoinTransaction.find({ user: req.params.userId })
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit),
      CoinTransaction.countDocuments({ user: req.params.userId }),
    ]);

    res.json({
      success: true,
      data: {
        transactions,
        page,
        pages: Math.ceil(total / limit),
        total,
      },
    });
  } catch (err) {
    res.status(500).json({ success: false, message: "Server error" });
  }
};

const today = () => new Date().toISOString().slice(0, 10);

// Pays one ad reward within the daily cap. { ok, earned, newBalance, remaining } or { ok: false, reason }.
async function creditAdReward(userId, meta = null) {
  const settings = await AppSettings.getSettings();
  const adRewardAmount = settings.coinRewards?.adReward || 15;
  const maxAdsPerDay = settings.coinRewards?.maxAdsPerDay || 5;
  const date = today();

  // Atomic: the counter only moves while under the daily limit.
  const bump = (upsert) =>
    AdRewardCounter.findOneAndUpdate(
      { user: userId, date, count: { $lt: maxAdsPerDay } },
      { $inc: { count: 1 } },
      { upsert, new: true },
    );
  let counter;
  try {
    counter = await bump(true);
  } catch (err) {
    // E11000: a concurrent request created today's counter first (or the cap was hit). Retry without upsert.
    if (err.code !== 11000) throw err;
    counter = await bump(false);
  }
  if (!counter) return { ok: false, reason: "daily_limit" };

  const user = await User.findOneAndUpdate(
    { _id: userId },
    { $inc: { coins: adRewardAmount } },
    { new: true },
  );
  if (!user) {
    await AdRewardCounter.findOneAndUpdate({ user: userId, date }, { $inc: { count: -1 } });
    return { ok: false, reason: "no_user" };
  }

  await CoinTransaction.create({
    user: userId,
    amount: adRewardAmount,
    balance: user.coins,
    type: "ad_reward",
    meta,
  });
  return { ok: true, earned: adRewardAmount, newBalance: user.coins, remaining: maxAdsPerDay - counter.count };
}

const adSource = async () => {
  const settings = await AppSettings.getSettings();
  return settings.coinRewards?.adRewardSource === "ssv" ? "ssv" : "client";
};

const limitReached = (res) =>
  res.status(429).json({ success: false, error: "daily_limit_reached", remaining: 0 });

// The app's claim after an ad. "client" mode pays it; "ssv" mode only reports whether Google's callback paid it.
exports.claimAdReward = async (req, res) => {
  try {
    const { userId, ref } = req.body;
    if (!userId) {
      return res.status(400).json({ success: false, message: "userId required" });
    }

    if ((await adSource()) === "ssv") {
      if (!ref) return res.status(410).json({ success: false, code: "UPDATE_REQUIRED" });
      const grant = await AdRewardGrant.findOne({ ref: String(ref), user: userId }).lean();
      if (!grant) return res.status(202).json({ success: false, pending: true });
      if (grant.status === "daily_limit") return limitReached(res);
      if (grant.status !== "credited") return res.status(202).json({ success: false, pending: true });
      const [user, counter, settings] = await Promise.all([
        User.findById(userId).select("coins").lean(),
        AdRewardCounter.findOne({ user: userId, date: today() }).lean(),
        AppSettings.getSettings(),
      ]);
      const max = settings.coinRewards?.maxAdsPerDay || 5;
      return res.json({
        success: true,
        earned: grant.earned,
        newBalance: user?.coins ?? 0,
        remaining: Math.max(0, max - (counter?.count || 0)),
      });
    }

    const result = await creditAdReward(userId, ref ? { ref: String(ref) } : null);
    if (!result.ok && result.reason === "daily_limit") return limitReached(res);
    if (!result.ok) return res.status(404).json({ success: false, message: "User not found" });
    res.json({ success: true, earned: result.earned, newBalance: result.newBalance, remaining: result.remaining });
  } catch (err) {
    res.status(500).json({ success: false, message: "Server error" });
  }
};

// Rejected callbacks since the server started (forged or broken); recorded ones are counted from the DB.
const ssvStats = { since: new Date(), rejected: 0 };

// GET callback from AdMob after a rewarded ad. Only a valid signature pays, so anything else still gets 200:
// AdMob's "Verify URL" test call must pass. 5xx only for our own failures, which Google retries.
exports.admobSsv = async (req, res) => {
  const rawQuery = (req.originalUrl.split("?")[1] || "");
  let params;
  try {
    params = await verifySsvQuery(rawQuery);
  } catch (err) {
    if (err.code === "KEYS_UNAVAILABLE") return res.status(503).end();
    ssvStats.rejected++;
    console.warn("[admob-ssv] not verified:", err.code || err.message);
    return res.status(200).end();
  }

  const transactionId = params.transaction_id;
  if (!transactionId) return res.status(200).end();
  const userId = mongoose.isValidObjectId(params.user_id) ? params.user_id : null;

  try {
    let grant;
    try {
      grant = await AdRewardGrant.create({
        transactionId,
        user: userId,
        ref: params.custom_data || null,
        adNetwork: params.ad_network || null,
        adUnit: params.ad_unit || null,
        status: "received",
      });
    } catch (err) {
      if (err.code === 11000) return res.status(200).end(); // Google's retry of one already recorded
      throw err;
    }

    if (!userId) grant.status = "no_user";
    else if ((await adSource()) !== "ssv") grant.status = "logged";
    else {
      const result = await creditAdReward(userId, { transactionId, ref: grant.ref, adNetwork: grant.adNetwork });
      grant.status = result.ok ? "credited" : result.reason;
      grant.earned = result.ok ? result.earned : 0;
    }
    await grant.save();
    res.status(200).end();
  } catch (err) {
    console.error("[admob-ssv] error:", err);
    res.status(500).end();
  }
};

// Admin: the last 24 hours of verified callbacks next to the app's claims, to see SSV covers every ad network.
exports.adSsvStats = async (req, res) => {
  try {
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const [byStatus, byNetwork, clientClaims, settings] = await Promise.all([
      AdRewardGrant.aggregate([{ $match: { createdAt: { $gte: since } } }, { $group: { _id: "$status", n: { $sum: 1 } } }]),
      AdRewardGrant.aggregate([{ $match: { createdAt: { $gte: since } } }, { $group: { _id: "$adNetwork", n: { $sum: 1 } } }, { $sort: { n: -1 } }]),
      CoinTransaction.countDocuments({ type: "ad_reward", createdAt: { $gte: since }, "meta.transactionId": { $exists: false } }),
      AppSettings.getSettings(),
    ]);
    res.json({
      data: {
        source: settings.coinRewards?.adRewardSource === "ssv" ? "ssv" : "client",
        callbacks: Object.fromEntries(byStatus.map((r) => [r._id, r.n])),
        networks: byNetwork.map((r) => ({ id: r._id, n: r.n })),
        clientClaims,
        rejectedSinceStart: ssvStats.rejected,
        serverStartedAt: ssvStats.since,
      },
    });
  } catch (err) {
    res.status(500).json({ error: "Failed" });
  }
};
