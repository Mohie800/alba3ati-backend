const mongoose = require("mongoose");
const ClientLog = require("../models/clientLog.model");
const AdminMark = require("../models/adminMark.model");
const { loadErrorStates, releasesReporting, lastUpdateAt } = require("../services/adminMarks.service");
const { clearSlow } = require("./attention.admin.controller");
const { paging, containsRegex, roomRegex, dateRange } = require("../../utils/listQuery");

const MAX_BATCH = 20;
const PER_HOUR = 200; // per user (or IP): a client stuck in an error loop can't flood the collection
const KINDS = /^[a-z_]{1,24}$/;

const str = (v, n) => (typeof v === "string" ? v.slice(0, n) : v == null ? null : String(v).slice(0, n));
const oid = (v) => (typeof v === "string" && mongoose.isValidObjectId(v) ? v : null);

// Same problem, different ids/numbers: one group.
const keyOf = (kind, message) =>
  `${kind}:${String(message || "")
    .replace(/[0-9a-f]{24}/gi, "<id>")
    .replace(/\d+/g, "#")
    .slice(0, 140)}`;

function smallData(d) {
  if (d == null || typeof d !== "object") return null;
  try {
    const s = JSON.stringify(d);
    return s.length <= 4000 ? d : { truncated: s.slice(0, 4000) };
  } catch {
    return null;
  }
}

function clean(raw, userId) {
  if (!raw || typeof raw !== "object" || !KINDS.test(raw.kind || "")) return null;
  const message = str(raw.message, 500) || "";
  const at = Date.parse(raw.at);
  return {
    kind: raw.kind,
    key: keyOf(raw.kind, raw.key || message),
    message,
    stack: str(raw.stack, 4000) || "",
    user: userId,
    roomId: str(raw.roomId, 16),
    phase: str(raw.phase, 24),
    mode: str(raw.mode, 12),
    screen: str(raw.screen, 80),
    app: str(raw.app, 24),
    update: str(raw.update, 40),
    platform: str(raw.platform, 24),
    count: Math.min(Math.max(parseInt(raw.count) || 1, 1), 10000),
    data: smallData(raw.data),
    crumbs: Array.isArray(raw.crumbs) ? raw.crumbs.slice(-50).map((c) => str(c, 160) || "") : [],
    clientAt: Number.isFinite(at) ? new Date(at) : null,
  };
}

const budget = new Map(); // who -> { n, resetAt }
function allow(who, n) {
  const now = Date.now();
  let b = budget.get(who);
  if (!b || now > b.resetAt) {
    b = { n: 0, resetAt: now + 3600 * 1000 };
    budget.set(who, b);
    if (budget.size > 5000) for (const [k, v] of budget) if (now > v.resetAt) budget.delete(k);
  }
  const room = Math.max(0, PER_HOUR - b.n);
  b.n += Math.min(n, room);
  return Math.min(n, room);
}

/** Saves one server-side report (e.g. hella stuck) without the HTTP path. Never throws. */
exports.saveClientLog = async (raw, userId) => {
  try {
    const doc = clean(raw, oid(userId));
    if (doc && allow(String(userId || "server"), 1)) await ClientLog.create(doc);
  } catch (err) {
    console.error("[clientLog] save failed:", err.message);
  }
};

exports.submit = async (req, res) => {
  try {
    const userId = oid(req.userId) || oid(req.body?.userId);
    const logs = Array.isArray(req.body?.logs) ? req.body.logs.slice(0, MAX_BATCH) : [];
    const docs = logs.map((l) => clean(l, userId)).filter(Boolean);
    const n = allow(userId || req.ip, docs.length);
    if (n > 0) await ClientLog.insertMany(docs.slice(0, n), { ordered: false });
    res.json({ success: true, saved: n });
  } catch (err) {
    console.error("[clientLog] submit failed:", err.message);
    res.status(500).json({ success: false });
  }
};

function filter(q) {
  const match = {};
  const created = dateRange(q.from, q.to);
  if (created) match.createdAt = created;
  if (q.kind && q.kind !== "all") match.kind = String(q.kind);
  if (q.key) match.key = String(q.key);
  if (q.user && oid(q.user)) match.user = new mongoose.Types.ObjectId(q.user);
  const term = (q.search || "").trim();
  if (term) {
    match.$or = [
      { message: containsRegex(term) },
      { roomId: roomRegex(term) },
      { update: containsRegex(term) },
      ...(oid(term) ? [{ user: new mongoose.Types.ObjectId(term) }] : []),
    ];
  }
  return match;
}

/** One row per problem (key): how often, how many players, which app updates. ?status=open|new|fixed|ignored|all (default all) */
exports.adminGroups = async (req, res) => {
  try {
    const { page, limit, skip } = paging(req.query);
    const sortField = req.query.sort === "-total" ? "total" : req.query.sort === "-users" ? "users" : "lastAt";
    const { status } = req.query;
    const [states, since] = await Promise.all([loadErrorStates(), lastUpdateAt()]);
    const keysIn = (...list) => [...states].filter(([, s]) => list.includes(s)).map(([k]) => k);
    const match = filter(req.query);
    const only = {
      open: { key: { $nin: keysIn("fixed", "ignored") } },
      new: { key: { $nin: keysIn("fixed", "ignored") } },
      fixed: { key: { $in: keysIn("fixed", "back") } },
      ignored: { key: { $in: keysIn("ignored") } },
    }[status];
    if (status === "new") {
      const firsts = since
        ? await ClientLog.aggregate([
            { $group: { _id: "$key", firstAt: { $min: "$createdAt" } } },
            { $match: { firstAt: { $gte: since } } },
          ])
        : [];
      match.$and = [{ key: { $in: firsts.map((f) => f._id) } }];
    }
    const [out] = await ClientLog.aggregate([
      { $match: only ? { $and: [match, only] } : match },
      { $sort: { createdAt: -1 } },
      {
        $group: {
          _id: "$key",
          kind: { $first: "$kind" },
          message: { $first: "$message" },
          total: { $sum: "$count" },
          reports: { $sum: 1 },
          users: { $addToSet: "$user" },
          updates: { $addToSet: "$update" },
          firstAt: { $min: "$createdAt" },
          lastAt: { $max: "$createdAt" },
        },
      },
      { $addFields: { users: { $size: { $setDifference: ["$users", [null]] } } } },
      { $sort: { [sortField]: -1, _id: 1 } },
      { $facet: { rows: [{ $skip: skip }, { $limit: limit }], total: [{ $count: "n" }] } },
    ]).allowDiskUse(true);
    const total = out.total[0]?.n || 0;
    // firstAt above only covers the filtered reports.
    const firsts = await ClientLog.aggregate([
      { $match: { key: { $in: out.rows.map((g) => g._id) } } },
      { $group: { _id: "$key", firstAt: { $min: "$createdAt" } } },
    ]);
    const firstOf = new Map(firsts.map((f) => [f._id, f.firstAt]));
    const groups = out.rows.map((g) => ({
      ...g,
      key: g._id,
      updates: g.updates.filter(Boolean).slice(0, 5),
      firstAt: firstOf.get(g._id) || g.firstAt,
      isNew: !!since && firstOf.get(g._id) >= since,
      state: states.get(g._id) || "open",
    }));
    res.json({ success: true, data: { groups, lastUpdateAt: since, total, page, pages: Math.ceil(total / limit) } });
  } catch (err) {
    console.error("[clientLog] groups failed:", err);
    res.status(500).json({ success: false, message: "Server error" });
  }
};

/** PUT { key, status: "fixed" | "ignored" | "open" } */
exports.adminMark = async (req, res) => {
  try {
    const { key, status } = req.body;
    if (typeof key !== "string" || !key || key.length > 400 || !["fixed", "ignored", "open"].includes(status)) {
      return res.status(400).json({ success: false, message: "Invalid error group" });
    }
    const which = { kind: "error", key };
    if (status === "open") {
      await AdminMark.deleteOne(which);
    } else {
      const releases = status === "fixed" ? await releasesReporting(key) : [];
      await AdminMark.updateOne(
        which,
        { $set: { status, releases, by: req.admin.id, at: new Date() } },
        { upsert: true },
      );
    }
    clearSlow();
    res.json({ success: true });
  } catch (err) {
    console.error("[clientLog] mark failed:", err);
    res.status(500).json({ success: false, message: "Server error" });
  }
};

/** Single reports, newest first (filter by key, user, search). */
exports.adminList = async (req, res) => {
  try {
    const { page, limit, skip } = paging(req.query);
    const match = filter(req.query);
    const [logs, total] = await Promise.all([
      ClientLog.find(match).sort({ createdAt: -1 }).skip(skip).limit(limit).populate("user", "name").lean(),
      ClientLog.countDocuments(match),
    ]);
    const state = req.query.key ? (await loadErrorStates()).get(String(req.query.key)) || "open" : null;
    res.json({ success: true, data: { logs, state, total, page, pages: Math.ceil(total / limit) } });
  } catch (err) {
    console.error("[clientLog] list failed:", err);
    res.status(500).json({ success: false, message: "Server error" });
  }
};
