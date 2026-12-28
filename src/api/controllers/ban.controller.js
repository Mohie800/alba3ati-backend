const BannedDevice = require("../models/bannedDevice.model");
const User = require("../models/user.model");
const { paging, containsRegex } = require("../../utils/listQuery");
const { kickBanned } = require("../services/banEnforcement.service");

const normalizeDeviceId = (id) => id.trim().toLowerCase();

const isValidDeviceId = (id) => {
  if (typeof id !== "string") return false;
  const trimmed = id.trim();
  return trimmed.length >= 8 && trimmed.length <= 255;
};

exports.banDevice = async (req, res) => {
  try {
    const { deviceId, reason, expiresAt } = req.body;

    if (!deviceId) {
      return res.status(400).json({ success: false, message: "deviceId is required" });
    }

    if (!isValidDeviceId(deviceId)) {
      return res.status(400).json({ success: false, message: "Invalid deviceId format (must be 8-255 characters)" });
    }

    if (!reason || !reason.trim()) {
      return res.status(400).json({ success: false, message: "reason is required" });
    }

    if (expiresAt && isNaN(Date.parse(expiresAt))) {
      return res.status(400).json({ success: false, message: "Invalid expiresAt date" });
    }
    if (expiresAt && new Date(expiresAt) <= new Date()) {
      return res.status(400).json({ success: false, message: "The end date must be in the future" });
    }

    const normalized = normalizeDeviceId(deviceId);

    // Use findOneAndUpdate with upsert to avoid race condition between findOne and create
    // An expired ban is over, so it must not block a new one
    await BannedDevice.deleteOne({ deviceId: normalized, expiresAt: { $ne: null, $lte: new Date() } });
    const existing = await BannedDevice.findOne({ deviceId: normalized });
    if (existing) {
      return res.status(409).json({ success: false, message: "Device is already banned" });
    }

    try {
      const ban = await BannedDevice.create({
        deviceId: normalized,
        reason: reason.trim(),
        bannedBy: req.admin.id,
        expiresAt: expiresAt ? new Date(expiresAt) : null,
      });

      kickBanned(req, normalized, ban.expiresAt);
      res.status(201).json({ success: true, data: { ban } });
    } catch (err) {
      // Handle race condition: if another request created the ban between our check and create
      if (err.code === 11000) {
        return res.status(409).json({ success: false, message: "Device is already banned" });
      }
      throw err;
    }
  } catch (err) {
    console.error("Ban device error:", err);
    res.status(500).json({ success: false, message: "Server error" });
  }
};

// normalized device id -> players on it. iPhone ids are saved in capitals, bans in small letters.
async function playersOnDevices(deviceIds) {
  const users = await User.find({
    deviceId: { $in: deviceIds.flatMap((d) => [d, d.toUpperCase()]) },
  })
    .select("name deviceId")
    .lean();
  const map = new Map();
  for (const u of users) {
    const id = normalizeDeviceId(u.deviceId);
    map.set(id, [...(map.get(id) || []), { _id: u._id, name: u.name }]);
  }
  return map;
}

// ?search=<device, reason or player name>&status=permanent|temporary|expired
exports.listBans = async (req, res) => {
  try {
    const { page, limit, skip } = paging(req.query);
    const now = new Date();
    const query = {};
    const rx = containsRegex(req.query.search);
    if (rx) {
      const named = await User.find({ name: rx, deviceId: { $ne: null } }).select("deviceId").limit(200).lean();
      query.$or = [
        { deviceId: rx },
        { reason: rx },
        { deviceId: { $in: named.map((u) => normalizeDeviceId(u.deviceId)) } },
      ];
    }
    if (req.query.status === "permanent") query.expiresAt = null;
    if (req.query.status === "temporary") query.expiresAt = { $gt: now };
    if (req.query.status === "expired") query.expiresAt = { $lte: now };

    const [found, total] = await Promise.all([
      BannedDevice.find(query)
        .populate("bannedBy", "username")
        .sort({ bannedAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      BannedDevice.countDocuments(query),
    ]);
    const players = await playersOnDevices(found.map((b) => b.deviceId));
    const bans = found.map((b) => ({ ...b, players: players.get(b.deviceId) || [] }));

    res.json({
      success: true,
      data: {
        bans,
        total,
        page,
        pages: Math.ceil(total / limit),
      },
    });
  } catch (err) {
    console.error("List bans error:", err);
    res.status(500).json({ success: false, message: "Server error" });
  }
};

exports.checkDevice = async (req, res) => {
  try {
    const rawId = req.params.deviceId;
    if (!rawId || !isValidDeviceId(rawId)) {
      return res.status(400).json({ success: false, message: "Invalid deviceId" });
    }

    const ban = await BannedDevice.findOne({ deviceId: normalizeDeviceId(rawId) }).populate(
      "bannedBy",
      "username"
    );

    if (!ban) {
      return res.json({ success: true, data: { banned: false } });
    }

    // Check if ban has expired
    if (ban.expiresAt && ban.expiresAt < new Date()) {
      await BannedDevice.deleteOne({ _id: ban._id });
      return res.json({ success: true, data: { banned: false } });
    }

    res.json({ success: true, data: { banned: true, ban } });
  } catch (err) {
    console.error("Check device error:", err);
    res.status(500).json({ success: false, message: "Server error" });
  }
};

exports.unbanDevice = async (req, res) => {
  try {
    const rawId = req.params.deviceId;
    if (!rawId || !isValidDeviceId(rawId)) {
      return res.status(400).json({ success: false, message: "Invalid deviceId" });
    }

    const result = await BannedDevice.findOneAndDelete({ deviceId: normalizeDeviceId(rawId) });

    if (!result) {
      return res.status(404).json({ success: false, message: "Ban not found for this device" });
    }

    res.json({ success: true, message: "Device unbanned" });
  } catch (err) {
    console.error("Unban device error:", err);
    res.status(500).json({ success: false, message: "Server error" });
  }
};
