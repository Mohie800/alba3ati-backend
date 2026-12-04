const User = require("../models/user.model");
const { containsRegex, dateRange } = require("../../utils/listQuery");
const Notification = require("../models/notification.model");
const {
  sendPushNotification,
} = require("../services/pushNotification.service");

exports.savePushToken = async (req, res) => {
  try {
    const { userId, token } = req.body;

    if (!userId || !token) {
      return res
        .status(400)
        .json({ success: false, message: "userId and token are required" });
    }

    await User.findByIdAndUpdate(userId, { expoPushToken: token });

    res.json({ success: true });
  } catch (err) {
    console.error("Save push token error:", err);
    res.status(500).json({ success: false, message: "Server error" });
  }
};

const toCount = (v) => {
  const n = parseInt(v, 10);
  return Number.isFinite(n) && n >= 0 ? n : null;
};

// Sanitizes the admin's segment filters; returns the cleaned audience + its User query
function buildAudience(raw) {
  if (!raw || typeof raw !== "object") return null;
  const audience = {};
  const filter = {};

  if (raw.activity === "never") {
    audience.activity = "never";
    filter["stats.gamesPlayed"] = { $in: [0, null] };
  } else {
    const games = {};
    const min = toCount(raw.minGames);
    const max = toCount(raw.maxGames);
    if (raw.activity === "played") {
      audience.activity = "played";
      games.$gte = 1;
    }
    if (min !== null) {
      audience.minGames = min;
      games.$gte = Math.max(games.$gte || 0, min);
    }
    if (max !== null) {
      audience.maxGames = max;
      games.$lte = max;
    }
    if (Object.keys(games).length) filter["stats.gamesPlayed"] = games;
  }

  if (raw.authProvider === "guest" || raw.authProvider === "google") {
    audience.authProvider = raw.authProvider;
    filter.authProvider = raw.authProvider;
  }
  if (raw.referred === "yes") filter.referredBy = { $ne: null };
  if (raw.referred === "no") filter.referredBy = null;
  if (raw.referred === "yes" || raw.referred === "no") audience.referred = raw.referred;

  const joined = dateRange(raw.joinedFrom, raw.joinedTo);
  if (joined) {
    filter.createdAt = joined;
    if (joined.$gte) audience.joinedFrom = raw.joinedFrom;
    if (joined.$lt) audience.joinedTo = raw.joinedTo;
  }

  return Object.keys(audience).length ? { audience, filter } : null;
}

exports.getAudienceCount = async (req, res) => {
  try {
    const seg = buildAudience(req.body.audience);
    const filter = seg ? seg.filter : {};
    const [total, reachable] = await Promise.all([
      User.countDocuments(filter),
      User.countDocuments({ ...filter, expoPushToken: { $ne: null } }),
    ]);
    res.json({ success: true, data: { total, reachable } });
  } catch (err) {
    console.error("Audience count error:", err);
    res.status(500).json({ success: false, message: "Server error" });
  }
};

exports.sendNotification = async (req, res) => {
  try {
    const { title, body, userIds, audience } = req.body;

    if (!title || !body) {
      return res
        .status(400)
        .json({ success: false, message: "Title and body are required" });
    }

    const targeted = Array.isArray(userIds) && userIds.length > 0;
    const seg = targeted ? null : buildAudience(audience);
    if (audience && !targeted && !seg) {
      return res
        .status(400)
        .json({ success: false, message: "Pick at least one audience filter" });
    }

    const type = targeted ? "targeted" : seg ? "segment" : "broadcast";

    const notification = await sendPushNotification({
      title,
      body,
      userIds: targeted ? userIds : undefined,
      userFilter: seg?.filter,
      audience: seg?.audience,
      type,
      sentBy: req.admin.id,
    });

    if (!notification) {
      return res
        .status(400)
        .json({ success: false, message: "No players with push enabled match this audience" });
    }

    res.json({ success: true, data: { notification } });
  } catch (err) {
    console.error("Send notification error:", err);
    res.status(500).json({ success: false, message: "Server error" });
  }
};

exports.getNotifications = async (req, res) => {
  try {
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 20;
    const skip = (page - 1) * limit;

    // ?search=&type=broadcast|targeted|segment|contact_response|game_forming&from=&to=
    const query = {};
    const rx = containsRegex(req.query.search);
    if (rx) query.$or = [{ title: rx }, { body: rx }];
    if (["broadcast", "targeted", "segment", "contact_response", "game_forming"].includes(req.query.type)) {
      query.type = req.query.type;
    }
    const sent = dateRange(req.query.from, req.query.to);
    if (sent) query.sentAt = sent;

    const [notifications, total] = await Promise.all([
      Notification.find(query)
        .sort({ sentAt: -1 })
        .skip(skip)
        .limit(limit)
        .populate("sentBy", "username"),
      Notification.countDocuments(query),
    ]);

    res.json({
      success: true,
      data: {
        notifications,
        total,
        page,
        pages: Math.ceil(total / limit),
      },
    });
  } catch (err) {
    console.error("Get notifications error:", err);
    res.status(500).json({ success: false, message: "Server error" });
  }
};

exports.getUserNotifications = async (req, res) => {
  try {
    const { userId } = req.params;

    // "Game starting" pushes go stale in minutes; keep them out of the inbox.
    const notifications = await Notification.find({
      recipients: userId,
      type: { $ne: "game_forming" },
    })
      .sort({ sentAt: -1 })
      .limit(50)
      .select("title body data type sentAt");

    res.json({ success: true, data: { notifications } });
  } catch (err) {
    console.error("Get user notifications error:", err);
    res.status(500).json({ success: false, message: "Server error" });
  }
};

exports.getPublicRoomPreference = async (req, res) => {
  try {
    const { userId } = req.params;
    const user = await User.findById(userId).select("notificationPreferences");

    if (!user) {
      return res
        .status(404)
        .json({ success: false, message: "User not found" });
    }

    const enabled = user.notificationPreferences?.publicRooms !== false;
    res.json({ success: true, data: { enabled } });
  } catch (err) {
    console.error("Get public room preference error:", err);
    res.status(500).json({ success: false, message: "Server error" });
  }
};

exports.updatePublicRoomPreference = async (req, res) => {
  try {
    const { userId } = req.params;
    const { enabled } = req.body;

    if (typeof enabled !== "boolean") {
      return res
        .status(400)
        .json({ success: false, message: "enabled must be boolean" });
    }

    const user = await User.findByIdAndUpdate(
      userId,
      { $set: { "notificationPreferences.publicRooms": enabled } },
      { new: true },
    ).select("notificationPreferences");

    if (!user) {
      return res
        .status(404)
        .json({ success: false, message: "User not found" });
    }

    res.json({
      success: true,
      data: {
        enabled: user.notificationPreferences?.publicRooms !== false,
      },
    });
  } catch (err) {
    console.error("Update public room preference error:", err);
    res.status(500).json({ success: false, message: "Server error" });
  }
};
