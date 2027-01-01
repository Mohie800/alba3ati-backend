const DailyStats = require("../models/dailyStats.model");
const User = require("../models/user.model");
const CoinTransaction = require("../models/coinTransaction.model");
const { STATS_TZ } = require("../game/dailyStats.game");

const dayFmt = new Intl.DateTimeFormat("en-CA", { timeZone: STATS_TZ, year: "numeric", month: "2-digit", day: "2-digit" });
const dayOf = (d) => dayFmt.format(d);
// Calendar arithmetic on "YYYY-MM-DD".
const addDays = (day, n) => new Date(Date.parse(day + "T00:00:00Z") + n * 86400000).toISOString().slice(0, 10);
const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : null);

const EARN = { game_complete: "games", game_win: "games", ad_reward: "ads", weekly_reward: "prizes", referral_bonus: "prizes", level_up: "prizes" };
const SPEND = { draw: "draws", shop_purchase: "shop", role_purchase: "shop" };

// GET /admin/analytics/growth?days=30
// Week against week, new-player funnel, return by sign-up week, coins per week.
exports.getGrowth = async (req, res) => {
  try {
    const days = Math.min(Math.max(parseInt(req.query.days) || 30, 7), 365);
    const today = dayOf(new Date());
    const COHORT_WEEKS = 6;
    // Enough history for the period, the 14-day comparison and 6 sign-up weeks.
    const from = addDays(today, -Math.max(days, 14, COHORT_WEEKS * 7));

    const stats = await DailyStats.find({ date: { $gte: from } })
      .select("date newUsers gamesPlayed appUsers activeUsers")
      .lean();
    const byDay = new Map(
      stats.map((s) => [
        s.date,
        {
          games: s.gamesPlayed || 0,
          app: new Set((s.appUsers || []).map(String)),
          played: new Set((s.activeUsers || []).map(String)),
        },
      ]),
    );
    const firstApp = stats.filter((s) => s.appUsers && s.appUsers.length).map((s) => s.date).sort()[0] || null;

    const signups = await User.find({ createdAt: { $gte: new Date(Date.parse(from + "T00:00:00Z") - 86400000) } })
      .select("_id createdAt")
      .lean();
    const users = signups.map((u) => ({ id: String(u._id), day: dayOf(u.createdAt) })).filter((u) => u.day >= from);

    const openedOn = (u, day) => byDay.get(day)?.app.has(u.id) || byDay.get(day)?.played.has(u.id);
    const playedWithin = (u, n) => {
      for (let i = 0; i <= n; i++) if (byDay.get(addDays(u.day, i))?.played.has(u.id)) return true;
      return false;
    };
    const openedAfter = (u) => {
      for (let d = addDays(u.day, 1); d <= today; d = addDays(d, 1)) if (openedOn(u, d)) return true;
      return false;
    };

    // This week (the last 7 full days) against the 7 before.
    const week = (endOffset) => {
      const list = Array.from({ length: 7 }, (_, i) => addDays(today, -endOffset - i));
      const ds = list.map((d) => byDay.get(d));
      const active = ds.map((d) => (d ? new Set([...d.app, ...d.played]).size : 0));
      const newUsers = users.filter((u) => list.includes(u.day));
      return {
        activePerDay: Math.round((active.reduce((a, b) => a + b, 0) / 7) * 10) / 10,
        gamesPerDay: Math.round((ds.reduce((a, d) => a + (d?.games || 0), 0) / 7) * 10) / 10,
        newUsers: newUsers.length,
        newPlayedShare: pct(newUsers.filter((u) => playedWithin(u, 7)).length, newUsers.length),
      };
    };
    const compare = { current: week(1), previous: week(8) };

    // Funnel for everyone who signed up in the period.
    const periodStart = addDays(today, -days + 1);
    const inPeriod = users.filter((u) => u.day >= periodStart);
    const d7Eligible = inPeriod.filter((u) => addDays(u.day, 7) <= today);
    const funnel = {
      signedUp: inPeriod.length,
      openedAgain: inPeriod.filter(openedAfter).length,
      firstGame: inPeriod.filter((u) => playedWithin(u, 7)).length,
      day7: d7Eligible.filter((u) => openedOn(u, addDays(u.day, 7))).length,
      day7Eligible: d7Eligible.length,
    };

    // Sign-up weeks, Saturday to Friday like the weekly leaderboard. Rates only over users old enough.
    const weekStart = (day) => {
      const dow = new Date(day + "T00:00:00Z").getUTCDay(); // 6 = Saturday
      return addDays(day, -((dow + 1) % 7));
    };
    const thisWeek = weekStart(today);
    const cohorts = Array.from({ length: COHORT_WEEKS }, (_, i) => addDays(thisWeek, -7 * (COHORT_WEEKS - 1 - i))).map((start) => {
      const members = users.filter((u) => u.day >= start && u.day < addDays(start, 7));
      const rate = (n, test) => {
        const elig = members.filter((u) => addDays(u.day, n) <= today);
        return elig.length ? pct(elig.filter(test).length, elig.length) : null;
      };
      return {
        week: start,
        newUsers: members.length,
        firstGame: rate(0, (u) => playedWithin(u, 7)),
        day1: rate(1, (u) => openedOn(u, addDays(u.day, 1))),
        day7: rate(7, (u) => openedOn(u, addDays(u.day, 7))),
      };
    });

    // Coins per week, by where they came from and where they went.
    const rows = await CoinTransaction.aggregate([
      { $match: { createdAt: { $gte: new Date(Date.parse(addDays(thisWeek, -7 * (COHORT_WEEKS - 1)) + "T00:00:00Z") - 86400000) } } },
      {
        $group: {
          _id: { week: { $dateTrunc: { date: "$createdAt", unit: "week", timezone: STATS_TZ, startOfWeek: "saturday" } }, type: "$type" },
          amount: { $sum: "$amount" },
        },
      },
    ]);
    const econ = new Map();
    for (const r of rows) {
      const wk = dayOf(r._id.week);
      if (!econ.has(wk)) econ.set(wk, { week: wk, earned: { games: 0, ads: 0, prizes: 0 }, spent: { draws: 0, shop: 0 } });
      const e = econ.get(wk);
      if (EARN[r._id.type]) e.earned[EARN[r._id.type]] += r.amount;
      else if (SPEND[r._id.type]) e.spent[SPEND[r._id.type]] += Math.abs(r.amount);
    }
    const economy = [...econ.values()].filter((e) => e.week >= addDays(thisWeek, -7 * (COHORT_WEEKS - 1))).sort((a, b) => (a.week < b.week ? -1 : 1));

    res.json({ success: true, data: { days, timezone: STATS_TZ, today, appTrackedSince: firstApp, compare, funnel, cohorts, economy } });
  } catch (err) {
    console.error("[analytics] growth:", err);
    res.status(500).json({ success: false, message: "Server error" });
  }
};
