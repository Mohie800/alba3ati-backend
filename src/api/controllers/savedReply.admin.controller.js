const SavedReply = require("../models/savedReply.model");

const text = (v) => (typeof v === "string" ? v.trim() : "");

exports.list = async (req, res) => {
  try {
    const replies = await SavedReply.find().sort({ title: 1 }).lean();
    res.json({ success: true, data: { replies } });
  } catch (err) {
    res.status(500).json({ success: false, message: "Server error" });
  }
};

exports.create = async (req, res) => {
  try {
    const title = text(req.body.title).slice(0, 60);
    const body = text(req.body.body);
    if (!title || !body || body.length > 2000) {
      return res.status(400).json({ success: false, message: "Title and text are required (2000 characters at most)" });
    }
    const reply = await SavedReply.create({ title, body });
    res.status(201).json({ success: true, data: { reply } });
  } catch (err) {
    res.status(500).json({ success: false, message: "Server error" });
  }
};

exports.remove = async (req, res) => {
  try {
    await SavedReply.deleteOne({ _id: req.params.id });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ success: false, message: "Server error" });
  }
};
