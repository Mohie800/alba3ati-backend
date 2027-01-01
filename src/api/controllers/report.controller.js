const Report = require("../models/report.model");
const { containsRegex, roomRegex, dateRange } = require("../../utils/listQuery");
const User = require("../models/user.model");
const BannedDevice = require("../models/bannedDevice.model");
const AccountBan = require("../models/accountBan.model");
const { banAccount } = require("../services/accountBan.service");
const Notification = require("../models/notification.model");
const { sendPushNotification } = require("../services/pushNotification.service");

exports.submitReport = async (req, res) => {
  try {
    const { reporter, reporterName, reportedPlayer, reportedPlayerName, room, roomId, reason, details } = req.body;

    if (!reporter || !reportedPlayer || !room || !reason) {
      return res.status(400).json({ success: false, message: "Missing required fields" });
    }

    if (reporter === reportedPlayer) {
      return res.status(400).json({ success: false, message: "Cannot report yourself" });
    }

    const report = await Report.create({
      reporter,
      reporterName: reporterName || "",
      reportedPlayer,
      reportedPlayerName: reportedPlayerName || "",
      room,
      roomId: roomId || "",
      reason,
      details: details || "",
    });

    res.status(201).json({ success: true, data: { report } });
  } catch (err) {
    if (err.code === 11000) {
      return res.status(400).json({ success: false, message: "Already reported this player in this game" });
    }
    console.error("Submit report error:", err);
    res.status(500).json({ success: false, message: "Server error" });
  }
};

exports.getReports = async (req, res) => {
  try {
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 20;
    const status = req.query.status;
    const reason = req.query.reason;
    const skip = (page - 1) * limit;

    const query = {};
    if (status) query.status = status;
    if (reason) query.reason = reason;
    const term = (req.query.search || "").trim();
    if (term) {
      const rx = containsRegex(term);
      query.$or = [
        { reporterName: rx },
        { reportedPlayerName: rx },
        { roomId: roomRegex(term) },
        { details: rx },
      ];
    }
    const created = dateRange(req.query.from, req.query.to);
    if (created) query.createdAt = created;

    const [found, total] = await Promise.all([
      Report.find(query).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      Report.countDocuments(query),
    ]);
    const counts = await Report.aggregate([
      { $match: { reportedPlayer: { $in: found.map((r) => r.reportedPlayer) } } },
      { $group: { _id: "$reportedPlayer", n: { $sum: 1 } } },
    ]);
    const timesReported = new Map(counts.map((c) => [String(c._id), c.n]));
    const reports = found.map((r) => ({
      ...r,
      timesReported: timesReported.get(String(r.reportedPlayer)) || 1,
    }));

    res.json({
      success: true,
      data: {
        reports,
        total,
        page,
        pages: Math.ceil(total / limit),
      },
    });
  } catch (err) {
    console.error("Get reports error:", err);
    res.status(500).json({ success: false, message: "Server error" });
  }
};

const HISTORY_LIMIT = 50;

// Everything on record about a reported player, apart from the report being viewed (if any).
async function playerHistory(playerId, deviceId, excludeReportId) {
  const others = { reportedPlayer: playerId, ...(excludeReportId && { _id: { $ne: excludeReportId } }) };
  const active = { $or: [{ expiresAt: null }, { expiresAt: { $gt: new Date() } }] };
  const [reports, statuses, reporters, phoneBan, accountBan] = await Promise.all([
    Report.find(others)
      .select("reporterName reason details status adminNote resolvedBy resolvedAt banExpiresAt createdAt")
      .populate("resolvedBy", "username")
      .sort({ createdAt: -1 })
      .limit(HISTORY_LIMIT),
    Report.aggregate([
      { $match: others },
      { $group: { _id: "$status", count: { $sum: 1 } } },
    ]),
    Report.distinct("reporter", others),
    deviceId
      ? BannedDevice.findOne({
          deviceId: deviceId.trim().toLowerCase(),
          ...active,
        }).populate("bannedBy", "username")
      : null,
    AccountBan.findOne({ user: playerId, ...active }).populate("bannedBy", "username"),
  ]);
  const ban = accountBan || phoneBan;

  const counts = { total: 0, pending: 0, dismissed: 0, warned: 0, banned: 0 };
  for (const { _id, count } of statuses) {
    counts[_id] = count;
    counts.total += count;
  }

  return {
    counts,
    reporterCount: reporters.length,
    activeBan: ban
      ? {
          reason: ban.reason,
          bannedAt: ban.bannedAt,
          expiresAt: ban.expiresAt,
          bannedBy: ban.bannedBy?.username || null,
        }
      : null,
    reports,
  };
}

exports.playerHistory = playerHistory;

exports.getReportDetail = async (req, res) => {
  try {
    const report = await Report.findById(req.params.id)
      .populate("reporter", "name")
      .populate("reportedPlayer", "name deviceId")
      .populate("room", "roomId status players createdAt")
      .populate("resolvedBy", "username");

    if (!report) {
      return res.status(404).json({ success: false, message: "Report not found" });
    }

    // A deleted account populates to null; its raw id still finds the history.
    const history = await playerHistory(
      report.reportedPlayer?._id || report.populated("reportedPlayer"),
      report.reportedPlayer?.deviceId,
      report._id
    );

    res.json({ success: true, data: { report, history } });
  } catch (err) {
    console.error("Get report detail error:", err);
    res.status(500).json({ success: false, message: "Server error" });
  }
};

exports.resolveReport = async (req, res) => {
  try {
    const { action, adminNote, expiresAt } = req.body;

    if (!action || !["dismissed", "warned", "banned"].includes(action)) {
      return res.status(400).json({ success: false, message: "Invalid action" });
    }

    // Validate expiresAt only when present (used by temporary blocks)
    if (expiresAt && isNaN(Date.parse(expiresAt))) {
      return res.status(400).json({ success: false, message: "Invalid expiresAt date" });
    }
    if (expiresAt && new Date(expiresAt) <= new Date()) {
      return res.status(400).json({ success: false, message: "expiresAt must be in the future" });
    }

    const report = await Report.findById(req.params.id);
    if (!report) {
      return res.status(404).json({ success: false, message: "Report not found" });
    }

    if (report.status !== "pending") {
      return res.status(400).json({ success: false, message: "Report already resolved" });
    }

    // WARN: notify the reported player (push + in-app record)
    if (action === "warned") {
      const title = "تحذير من الإدارة";
      const body =
        adminNote && adminNote.trim()
          ? adminNote.trim()
          : "تلقيت تحذيراً من إدارة اللعبة بسبب مخالفة. يرجى الالتزام بقواعد اللعب.";
      const data = { type: "warning", reportId: report._id.toString() };

      // Fire-and-forget — must not block or fail the resolve response.
      sendPushNotification({
        title,
        body,
        data,
        userIds: [report.reportedPlayer.toString()],
        type: "targeted",
        sentBy: req.admin.id,
      })
        .then(async (notification) => {
          // sendPushNotification returns null (and creates NO record) when the
          // player has no valid Expo token. Create the record anyway so the warn
          // is always visible in the app's notifications screen.
          if (!notification) {
            await Notification.create({
              title,
              body,
              data,
              type: "targeted",
              recipients: [report.reportedPlayer],
              recipientCount: 1,
              sentBy: req.admin.id,
            });
          }
        })
        .catch((err) => console.error("Warn notification error:", err));
    }

    // BAN / TEMP-BLOCK: the account and its phones (optionally time-limited)
    if (action === "banned") {
      if (!(await User.exists({ _id: report.reportedPlayer }))) {
        return res.status(409).json({
          success: false,
          message: "Not banned: this account was deleted. The report is still open.",
        });
      }
      await banAccount(req.app.get("io"), report.reportedPlayer, {
        reason: adminNote || `Banned via report: ${report.reason}`,
        expiresAt,
        by: req.admin.id,
      });
    }

    report.status = action;
    report.adminNote = adminNote || null;
    if (action === "banned") report.banExpiresAt = expiresAt ? new Date(expiresAt) : null;
    report.resolvedBy = req.admin.id;
    report.resolvedAt = new Date();
    await report.save();

    res.json({ success: true, data: { report } });
  } catch (err) {
    console.error("Resolve report error:", err);
    res.status(500).json({ success: false, message: "Server error" });
  }
};
