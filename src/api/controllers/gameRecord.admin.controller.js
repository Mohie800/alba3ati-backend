const mongoose = require("mongoose");
const GameRecord = require("../models/gameRecord.model");
const User = require("../models/user.model");
const { presentGame } = require("../services/farming.service");
const { paging, containsRegex, roomRegex, dateRange, sortSpec } = require("../../utils/listQuery");

const SORTS = { endedAt: "endedAt", rounds: "rounds" };
const oid = (v) => (mongoose.isValidObjectId(v) ? new mongoose.Types.ObjectId(String(v)) : null);

const roomType = (g) => (g.isQuickPlay ? "quick" : g.isPublic ? "public" : "private");

// ?mode=classic|hella&type=quick|public|private&result=0|1|2|3&player=<id>&search=<room or player>&from=&to=&sort=
exports.list = async (req, res) => {
  try {
    const { page, limit, skip } = paging(req.query);
    const { mode, type, result } = req.query;
    const query = {};
    if (["classic", "hella"].includes(mode)) query.mode = mode;
    if (["0", "1", "2", "3"].includes(result)) query.result = result;
    if (type === "quick") query.isQuickPlay = true;
    if (type === "public") Object.assign(query, { isPublic: true, isQuickPlay: { $ne: true } });
    if (type === "private") Object.assign(query, { isPublic: { $ne: true }, isQuickPlay: { $ne: true } });
    const ended = dateRange(req.query.from, req.query.to);
    if (ended) query.endedAt = ended;
    const playerId = req.query.player ? oid(req.query.player) : null;
    if (req.query.player) query["players.user"] = playerId;

    const term = (req.query.search || "").trim();
    if (term) {
      const users = await User.find({ name: containsRegex(term) }).select("_id").limit(200).lean();
      query.$or = [{ roomId: roomRegex(term) }, { "players.user": { $in: users.map((u) => u._id) } }];
    }

    const [records, total] = await Promise.all([
      GameRecord.find(query)
        .select("-actions")
        .sort(sortSpec(req.query.sort, SORTS, { endedAt: -1, _id: -1 }))
        .skip(skip)
        .limit(limit)
        .lean(),
      GameRecord.countDocuments(query),
    ]);

    const games = records.map((g) => {
      const me = playerId && g.players.find((p) => String(p.user) === String(playerId));
      return {
        _id: g._id,
        roomId: g.roomId,
        gameNumber: g.gameNumber,
        mode: g.mode,
        type: roomType(g),
        result: g.result,
        rounds: g.rounds,
        endedAt: g.endedAt,
        seconds: g.startedAt ? Math.round((g.endedAt - g.startedAt) / 1000) : null,
        playerCount: g.players.length,
        ...(me && {
          player: {
            roleId: me.roleId,
            dealtRoleId: me.dealtRoleId,
            outcome: me.outcome,
            leftMidGame: me.leftMidGame,
          },
        }),
      };
    });
    res.json({ success: true, data: { games, total, page, pages: Math.ceil(total / limit) } });
  } catch (err) {
    console.error("Game records error:", err);
    res.status(500).json({ success: false, message: "Server error" });
  }
};

exports.detail = async (req, res) => {
  try {
    const game = oid(req.params.id) && (await GameRecord.findById(req.params.id).lean());
    if (!game) return res.status(404).json({ success: false, message: "Game not found" });
    const ids = [...game.players.map((p) => p.user), oid(game.dealtBy)].filter(Boolean);
    const users = await User.find({ _id: { $in: ids } }).select("name").lean();
    const byId = new Map(users.map((u) => [String(u._id), { _id: String(u._id), name: u.name }]));
    const shown = presentGame(game, (id) => byId.get(String(id)) || null);
    res.json({ success: true, data: { game: { ...shown, mode: game.mode, type: roomType(game) } } });
  } catch (err) {
    console.error("Game record error:", err);
    res.status(500).json({ success: false, message: "Server error" });
  }
};
