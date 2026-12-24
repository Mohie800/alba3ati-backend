const weekly = require("../services/weeklyLeaderboard.service");
const { weekReport } = require("../services/farming.service");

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
    res.json({ success: true, data: await weekReport(week) });
  } catch (error) {
    console.error("Suspicious games error:", error);
    res.status(500).json({ success: false, message: "Server error" });
  }
};
