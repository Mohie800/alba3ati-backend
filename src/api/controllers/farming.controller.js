const weekly = require("../services/weeklyLeaderboard.service");
const { weekReport } = require("../services/farming.service");
const { withReviews } = require("../services/adminMarks.service");
const AdminMark = require("../models/adminMark.model");
const { clearSlow } = require("./attention.admin.controller");

// "YYYY-MM-DD" of a past or current week's Saturday
const isWeek = (w) => {
  const day = /^\d{4}-\d{2}-\d{2}$/.test(w) ? new Date(`${w}T00:00:00Z`) : null;
  return !!day && !isNaN(day) && day.getUTCDay() === 6 && w <= weekly.weekKey();
};

// GET /api/admin/suspicious-games?week=
exports.adminSuspicious = async (req, res) => {
  try {
    const week = req.query.week || weekly.weekKey();
    if (!isWeek(week)) {
      return res.status(400).json({ success: false, message: "Invalid week" });
    }
    res.json({ success: true, data: await withReviews(await weekReport(week)) });
  } catch (error) {
    console.error("Suspicious games error:", error);
    res.status(500).json({ success: false, message: "Server error" });
  }
};

// PUT /api/admin/suspicious-games/review { key, games, reviewed }
exports.adminReview = async (req, res) => {
  try {
    const { key, games, reviewed } = req.body;
    if (typeof key !== "string" || !/^(group|hella):[\w:-]{1,80}$/.test(key) || !Number.isInteger(games)) {
      return res.status(400).json({ success: false, message: "Invalid group" });
    }
    const which = { kind: "suspicious", key };
    if (reviewed) {
      await AdminMark.updateOne(
        which,
        { $set: { status: "reviewed", games, by: req.admin.id, at: new Date() } },
        { upsert: true },
      );
    } else {
      await AdminMark.deleteOne(which);
    }
    clearSlow();
    res.json({ success: true });
  } catch (error) {
    console.error("Suspicious review error:", error);
    res.status(500).json({ success: false, message: "Server error" });
  }
};
