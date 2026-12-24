const User = require("../models/user.model");
const NameChangeLog = require("../models/nameChangeLog.model");

const NAME_CHANGE_DAYS = 30;
const WAIT_MS = NAME_CHANGE_DAYS * 24 * 60 * 60 * 1000;

// When this player may change their name again; null = now.
async function nextNameChangeAt(userId, now = Date.now()) {
  const last = await NameChangeLog.findOne({ user: userId, limited: true }).sort({ changedAt: -1 }).lean();
  if (!last) return null;
  const next = new Date(last.changedAt.getTime() + WAIT_MS);
  return next > now ? next : null;
}

// Returns { user, nextChangeAt, locked }. The name a player signed up with isn't a change.
async function changeName(user, newName) {
  if (user.name === newName) return { user, nextChangeAt: await nextNameChangeAt(user._id) };

  const wait = await nextNameChangeAt(user._id);
  if (wait) return { user, nextChangeAt: wait, locked: true };

  // Logged first, then renamed only from the name we read, so two requests at once can't both win.
  const log = await NameChangeLog.create({ user: user._id, oldName: user.name || "-", newName, limited: true });
  const renamed = await User.findOneAndUpdate(
    { _id: user._id, name: user.name ?? null },
    { $set: { name: newName } },
    { new: true },
  );
  if (!renamed) await NameChangeLog.deleteOne({ _id: log._id });
  return {
    user: renamed || (await User.findById(user._id)) || user,
    nextChangeAt: await nextNameChangeAt(user._id),
    locked: !renamed,
  };
}

module.exports = { NAME_CHANGE_DAYS, nextNameChangeAt, changeName };
