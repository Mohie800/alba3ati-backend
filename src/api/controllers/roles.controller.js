const { ROLES, FREE_ROLE_IDS } = require("../../utils/constants");
const RoleConfig = require("../models/roleConfig.model");
const AppSettings = require("../models/appSettings.model");
const User = require("../models/user.model");
const CoinTransaction = require("../models/coinTransaction.model");

// Merge the hardcoded ROLES with their admin config. `locked` is the effective
// online lock (false for every role while onlineRolesFree is on) so app builds
// that read it directly follow the switch. `price` > 0 marks a paid role.
async function buildRoleList(onlineRolesFree) {
  const configs = await RoleConfig.find();
  const byId = {};
  configs.forEach((c) => {
    byId[c.roleId] = c;
  });
  return ROLES.map((r) => {
    const cfg = byId[r.id];
    const free = FREE_ROLE_IDS.includes(r.id);
    return {
      roleId: r.id,
      name: r.name,
      color: r.color,
      locked: !free && !onlineRolesFree && !!(cfg && cfg.locked),
      price: free ? 0 : cfg ? cfg.price : 0,
    };
  });
}

exports.buildRoleList = buildRoleList;

// GET /api/roles — public list of roles with lock/price metadata.
exports.getRoles = async (req, res) => {
  try {
    const settings = await AppSettings.getSettings();
    const onlineRolesFree = settings.onlineRolesFree !== false;
    const roles = await buildRoleList(onlineRolesFree);
    res.json({ success: true, data: { roles, onlineRolesFree } });
  } catch (err) {
    res.status(500).json({ success: false, message: "Server error" });
  }
};

// GET /api/roles/owned/:userId — the roles a user has unlocked.
exports.getOwnedRoles = async (req, res) => {
  try {
    const user = await User.findById(req.params.userId).select("ownedRoles");
    if (!user) {
      return res
        .status(404)
        .json({ success: false, message: "User not found" });
    }
    res.json({ success: true, data: { ownedRoles: user.ownedRoles || [] } });
  } catch (err) {
    res.status(500).json({ success: false, message: "Server error" });
  }
};

// POST /api/roles/purchase { userId, roleId } — buy a locked role with coins.
exports.purchaseRole = async (req, res) => {
  try {
    const { userId, roleId } = req.body;
    if (!userId || !roleId) {
      return res
        .status(400)
        .json({ success: false, message: "userId and roleId required" });
    }

    // Must be a real game role.
    const roleDef = ROLES.find((r) => r.id === roleId);
    if (!roleDef) {
      return res.status(404).json({ success: false, error: "role_not_found" });
    }

    // Free roles are never sellable, even if a stale config prices one.
    if (FREE_ROLE_IDS.includes(roleId)) {
      return res.status(400).json({ success: false, error: "not_purchasable" });
    }

    // Any priced role can be bought, even while it is free online: owning it
    // unlocks it in offline mode (and online whenever online locks are on).
    const config = await RoleConfig.findOne({ roleId });
    if (!config || !(config.price > 0)) {
      return res.status(400).json({ success: false, error: "not_purchasable" });
    }

    const price = config.price;

    // Atomic purchase: check balance >= price AND role not already owned.
    const result = await User.findOneAndUpdate(
      {
        _id: userId,
        coins: { $gte: price },
        ownedRoles: { $ne: roleId },
      },
      { $inc: { coins: -price }, $addToSet: { ownedRoles: roleId } },
      { new: true }
    );

    if (!result) {
      // Determine the specific failure.
      const user = await User.findById(userId).select("coins ownedRoles");
      if (!user) {
        return res
          .status(404)
          .json({ success: false, message: "User not found" });
      }
      if ((user.ownedRoles || []).includes(roleId)) {
        return res.status(400).json({ success: false, error: "already_owned" });
      }
      return res
        .status(400)
        .json({ success: false, error: "insufficient_coins" });
    }

    await CoinTransaction.create({
      user: userId,
      amount: -price,
      balance: result.coins,
      type: "role_purchase",
      meta: { roleId, price },
    });

    console.info(
      `[Roles] Role purchased: user=${userId} role=${roleId} price=${price}`
    );
    res.json({
      success: true,
      newBalance: result.coins,
      ownedRoles: result.ownedRoles,
    });
  } catch (err) {
    res.status(500).json({ success: false, message: "Server error" });
  }
};
