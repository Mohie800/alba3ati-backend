const AdminMark = require("../models/adminMark.model");
const ClientLog = require("../models/clientLog.model");

// The build an error came from: the update id, or the app version for the bundle in the store.
const releaseOf = (update, app) => (!update || update === "embedded" ? app || null : update);

// Update ids are UUIDv7: the first 48 bits are the publish time in ms.
function updateTime(id) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-7/i.test(id || "")) return null;
  return new Date(parseInt(id.replace("-", "").slice(0, 12), 16));
}

const newestUpdate = (ids) => ids.map(updateTime).filter(Boolean).sort((a, b) => b - a)[0] || null;

const suspiciousKey = {
  group: (g) => `group:${g._id}`,
  hella: (week, r) => `hella:${week}:${r._id}`,
};

// Adds key and review to every group. A review stops counting once more games are flagged.
async function withReviews(report) {
  const groups = report.groups.map((g) => ({ ...g, key: suspiciousKey.group(g) }));
  const hellaRooms = report.hellaRooms.map((r) => ({ ...r, key: suspiciousKey.hella(report.week, r) }));
  const all = [...groups, ...hellaRooms];
  const marks = await AdminMark.find({ kind: "suspicious", key: { $in: all.map((g) => g.key) } }).lean();
  const byKey = new Map(marks.map((m) => [m.key, m]));
  for (const g of all) {
    const m = byKey.get(g.key);
    g.reviewed = !!m && g.games.length <= m.games;
    g.newSinceReview = m ? Math.max(0, g.games.length - m.games) : 0;
  }
  return { ...report, groups, hellaRooms, unreviewed: all.filter((g) => !g.reviewed).length };
}

// Pure: key -> "ignored" | "fixed" | "back" (fixed, then reported by a release that didn't have it before).
function errorStates(marks, seenAfter) {
  const out = new Map();
  for (const m of marks) {
    const before = new Set(m.releases || []);
    const after = seenAfter.get(m.key) || [];
    out.set(m.key, m.status === "fixed" && after.some((r) => r && !before.has(r)) ? "back" : m.status);
  }
  return out;
}

async function loadErrorStates() {
  const marks = await AdminMark.find({ kind: "error" }).lean();
  const fixed = marks.filter((m) => m.status === "fixed");
  const seenAfter = new Map();
  if (fixed.length) {
    const rows = await ClientLog.aggregate([
      { $match: { $or: fixed.map((m) => ({ key: m.key, createdAt: { $gt: m.at } })) } },
      { $group: { _id: { key: "$key", update: "$update", app: "$app" } } },
    ]);
    for (const { _id } of rows) {
      const list = seenAfter.get(_id.key) || [];
      seenAfter.set(_id.key, [...list, releaseOf(_id.update, _id.app)]);
    }
  }
  return errorStates(marks, seenAfter);
}

async function releasesReporting(key) {
  const rows = await ClientLog.aggregate([
    { $match: { key } },
    { $group: { _id: { update: "$update", app: "$app" } } },
  ]);
  return rows.map((r) => releaseOf(r._id.update, r._id.app)).filter(Boolean);
}

// When the newest app update went out, judged from the reports themselves.
const lastUpdateAt = async () => newestUpdate(await ClientLog.distinct("update"));

module.exports = {
  updateTime,
  newestUpdate,
  withReviews,
  errorStates,
  loadErrorStates,
  releasesReporting,
  lastUpdateAt,
};
