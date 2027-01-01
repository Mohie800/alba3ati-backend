const Contact = require("../models/contact.model");
const Report = require("../models/report.model");
const AccountBan = require("../models/accountBan.model");
const ClientLog = require("../models/clientLog.model");
const weekly = require("../services/weeklyLeaderboard.service");
const { weekReport } = require("../services/farming.service");
const { withReviews, loadErrorStates, lastUpdateAt } = require("../services/adminMarks.service");

// The week report and error groups read many documents, so they are reused for a few minutes.
const SLOW_TTL = 5 * 60 * 1000;
let slow = null;

async function newErrors() {
  const since = await lastUpdateAt();
  if (!since) return 0;
  const [states, groups] = await Promise.all([
    loadErrorStates(),
    ClientLog.aggregate([
      { $group: { _id: "$key", firstAt: { $min: "$createdAt" } } },
      { $match: { firstAt: { $gte: since } } },
    ]),
  ]);
  return groups.filter((g) => !["fixed", "ignored"].includes(states.get(g._id))).length;
}

async function slowCounts() {
  if (slow && Date.now() - slow.at < SLOW_TTL) return slow.value;
  const [report, errors] = await Promise.all([
    weekReport(weekly.weekKey()).then(withReviews),
    newErrors(),
  ]);
  slow = { at: Date.now(), value: { suspicious: report.unreviewed, newErrors: errors } };
  return slow.value;
}

exports.clearSlow = () => {
  slow = null;
};

exports.get = async (req, res) => {
  try {
    const [reports, messages, frozen, rest] = await Promise.all([
      Report.countDocuments({ status: "pending" }),
      Contact.countDocuments({ status: "new" }),
      AccountBan.countDocuments({ status: "frozen" }),
      slowCounts(),
    ]);
    res.json({ success: true, data: { reports, messages, frozen, ...rest } });
  } catch (err) {
    console.error("Attention counts error:", err);
    res.status(500).json({ success: false, message: "Server error" });
  }
};
