const AccountBan = require("../models/accountBan.model");
const BannedDevice = require("../models/bannedDevice.model");
const User = require("../models/user.model");
const UserDevice = require("../models/userDevice.model");
const { kickAccount, kickDevice } = require("./banEnforcement.service");

const MAX_DEVICES = 20; // a script can invent phone ids without end
const CACHE_TTL = 60 * 1000;

const normalize = (id) => (typeof id === "string" ? id.trim().toLowerCase() : "");
const isActive = (ban) => !!ban && (!ban.expiresAt || new Date(ban.expiresAt) > new Date());

// Active account bans in memory, so requests don't each cost a DB read. Single process: changes clear it at once.
let cache = null;
let loadedAt = 0;
let version = 0;
const clearCache = () => {
  cache = null;
  version++;
};

async function accountBan(userId) {
  if (!userId) return null;
  if (!cache || Date.now() - loadedAt > CACHE_TTL) {
    const started = version;
    const rows = await AccountBan.find().select("user status reason expiresAt").lean();
    const map = new Map(rows.map((b) => [String(b.user), b]));
    if (started === version) {
      cache = map;
      loadedAt = Date.now();
    }
    const ban = map.get(String(userId));
    return isActive(ban) ? ban : null;
  }
  const ban = cache.get(String(userId));
  return isActive(ban) ? ban : null;
}

async function deviceBan(deviceId) {
  const id = normalize(deviceId);
  const ban = id ? await BannedDevice.findOne({ deviceId: id }) : null;
  return isActive(ban) ? ban : null;
}

const findBan = async ({ userId, deviceId }) => (await accountBan(userId)) || (await deviceBan(deviceId));

// The app shows its ban screen for this code, whichever of the two bans it was.
const refuseBanned = (res, ban) =>
  res.status(403).json({
    success: false,
    code: "DEVICE_BANNED",
    error: "This device has been banned",
    reason: ban.reason,
    expiresAt: ban.expiresAt,
  });

const remembered = new Set();
async function rememberDevice(userId, deviceId) {
  const id = normalize(deviceId);
  if (!userId || id.length < 8 || id.length > 255) return;
  const key = `${userId}:${id}`;
  if (remembered.has(key)) return;
  try {
    if ((await UserDevice.countDocuments({ user: userId })) >= MAX_DEVICES) return;
    await UserDevice.updateOne({ user: userId, deviceId: id }, {}, { upsert: true });
    if (remembered.size > 20000) remembered.clear();
    remembered.add(key);
  } catch (err) {
    if (err.code !== 11000) console.error("rememberDevice error:", err.message);
  }
}

async function devicesOf(userId) {
  const [user, rows] = await Promise.all([
    User.findById(userId).select("deviceId").lean(),
    UserDevice.find({ user: userId }).select("deviceId").lean(),
  ]);
  return [...new Set([normalize(user?.deviceId), ...rows.map((r) => r.deviceId)])].filter(Boolean);
}

async function banAccount(io, userId, { reason, expiresAt = null, by = null, status = "banned", game }) {
  const ends = expiresAt ? new Date(expiresAt) : null;
  await AccountBan.findOneAndUpdate(
    { user: userId },
    {
      $set: { status, reason, bannedBy: by, bannedAt: new Date(), expiresAt: ends, ...(game && { game }) },
    },
    { upsert: true },
  );
  clearCache();

  const devices = await devicesOf(userId);
  await BannedDevice.deleteMany({ deviceId: { $in: devices }, expiresAt: { $ne: null, $lte: new Date() } });
  const row = { reason, bannedBy: by, bannedAt: new Date(), expiresAt: ends };
  await BannedDevice.updateMany({ deviceId: { $in: devices }, account: userId }, { $set: row });
  for (const deviceId of devices) {
    // A phone already banned for another reason keeps that ban.
    await BannedDevice.updateOne(
      { deviceId },
      { $setOnInsert: { ...row, account: userId } },
      { upsert: true },
    );
  }

  await kickAccount(io, userId);
  for (const deviceId of devices) await kickDevice(io, deviceId);
}

// Lets the player back in on every phone of theirs, whoever's ban had closed it.
async function unbanAccount(userId) {
  const devices = await devicesOf(userId);
  const [account, phones] = await Promise.all([
    AccountBan.deleteOne({ user: userId }),
    BannedDevice.deleteMany({ $or: [{ account: userId }, { deviceId: { $in: devices } }] }),
  ]);
  clearCache();
  return account.deletedCount + phones.deletedCount > 0;
}

const forgetDevices = (userId) => UserDevice.deleteMany({ user: userId });

module.exports = {
  accountBan,
  deviceBan,
  findBan,
  refuseBanned,
  rememberDevice,
  devicesOf,
  banAccount,
  unbanAccount,
  forgetDevices,
  clearCache,
};
