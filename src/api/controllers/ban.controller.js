const BannedDevice = require("../models/bannedDevice.model");
const User = require("../models/user.model");
const { paging, containsRegex } = require("../../utils/listQuery");
const { kickBanned } = require("../services/banEnforcement.service");
const { banAccount, unbanAccount } = require("../services/accountBan.service");
const AccountBan = require("../models/accountBan.model");
const mongoose = require("mongoose");

const CHEAT_REASON = "الغش باستخدام برامج آلية وحسابات وهمية";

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

// POST /api/admin/players/:id/ban { reason, expiresAt }: the account and every phone it has used
exports.banPlayer = async (req, res) => {
  try {
    const { reason, expiresAt } = req.body;
    if (typeof reason !== "string" || !reason.trim()) {
      return res.status(400).json({ success: false, message: "reason is required" });
    }
    if (expiresAt && !(new Date(expiresAt) > new Date())) {
      return res.status(400).json({ success: false, message: "The end date must be in the future" });
    }
    if (!(await User.exists({ _id: req.params.id }))) {
      return res.status(404).json({ success: false, message: "Player not found" });
    }
    await banAccount(req.app.get("io"), req.params.id, { reason: reason.trim(), expiresAt, by: req.admin.id });
    res.status(201).json({ success: true });
  } catch (err) {
    console.error("Ban player error:", err);
    res.status(500).json({ success: false, message: "Server error" });
  }
};

// DELETE /api/admin/players/:id/ban
exports.unbanPlayer = async (req, res) => {
  try {
    await unbanAccount(req.params.id);
    res.json({ success: true });
  } catch (err) {
    console.error("Unban player error:", err);
    res.status(500).json({ success: false, message: "Server error" });
  }
};

// GET /api/admin/frozen: accounts the speed check stopped, by match
exports.listFrozen = async (req, res) => {
  try {
    const rows = await AccountBan.find({ status: "frozen" })
      .sort({ bannedAt: -1 })
      .populate("user", "name authProvider createdAt coins stats.gamesPlayed")
      .lean();
    const games = new Map();
    for (const { user, game, bannedAt } of rows) {
      if (!user) continue;
      const key = `${game?.roomId}:${game?.gameNumber}`;
      if (!games.has(key)) games.set(key, { _id: key, ...game, frozenAt: bannedAt, accounts: [] });
      games.get(key).accounts.push({ ...user, gamesPlayed: user.stats?.gamesPlayed || 0, stats: undefined });
    }
    res.json({ success: true, data: { games: [...games.values()] } });
  } catch (err) {
    console.error("Frozen list error:", err);
    res.status(500).json({ success: false, message: "Server error" });
  }
};

// PUT /api/admin/frozen { users, action: "ban" | "release" }
exports.resolveFrozen = async (req, res) => {
  try {
    const { users, action } = req.body;
    const valid =
      Array.isArray(users) && users.length > 0 && users.length <= 100 && users.every((id) => mongoose.isValidObjectId(id));
    if (!valid || !["ban", "release"].includes(action)) {
      return res.status(400).json({ success: false, message: "Invalid request" });
    }
    const frozen = await AccountBan.find({ user: { $in: users }, status: "frozen" }).select("user").lean();
    for (const { user } of frozen) {
      if (action === "release") await unbanAccount(user);
      else await banAccount(req.app.get("io"), user, { reason: CHEAT_REASON, by: req.admin.id });
    }
    res.json({ success: true, data: { count: frozen.length } });
  } catch (err) {
    console.error("Resolve frozen error:", err);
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
    if (result.account) await unbanAccount(result.account);

    res.json({ success: true, message: "Device unbanned" });
  } catch (err) {
    console.error("Unban device error:", err);
    res.status(500).json({ success: false, message: "Server error" });
  }
};
