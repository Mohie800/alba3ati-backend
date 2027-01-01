const ShopItem = require("../models/shopItem.model");
const User = require("../models/user.model");
const CoinTransaction = require("../models/coinTransaction.model");
const AppSettings = require("../models/appSettings.model");
const { HELLA_SLOT, HELLA_TYPES, isHellaType } = require("../services/hellaItems");
const { activePromo } = require("../services/petPromo.service");

exports.getItems = async (req, res) => {
  try {
    // الحلة items (pets) come from cards, never the coin shop.
    const items = await ShopItem.find({ isActive: true, type: { $nin: HELLA_TYPES } }).sort({
      sortOrder: 1,
    });
    res.json({ success: true, data: { items } });
  } catch (err) {
    res.status(500).json({ success: false, message: "Server error" });
  }
};

exports.getOwned = async (req, res) => {
  try {
    const user = await User.findById(req.params.userId).select(
      "ownedFrames frame ownedNameColors nameColor ownedProfilePictures equippedProfilePicture hellaCharacter hellaColor ownedHellaItems hellaLoadout",
    );
    if (!user) {
      return res
        .status(404)
        .json({ success: false, message: "User not found" });
    }
    // The coin shop never lists الحلة items, so دولابك gets the owned ones' names here,
    // plus the promo pet while it is lent (promoUntil).
    const promo = activePromo(await AppSettings.getSettings());
    const lent = promo && !(user.ownedHellaItems || []).includes(promo.itemId) ? promo.itemId : null;
    const ids = [...(user.ownedHellaItems || []), ...(lent ? [lent] : [])];
    const hellaItems = ids.length
      ? (await ShopItem.find({ itemId: { $in: ids } }).select("-_id itemId type name rarity").lean()).map((i) =>
          i.itemId === lent ? { ...i, promoUntil: promo.endsAt } : i,
        )
      : [];
    res.json({
      success: true,
      data: {
        ownedFrames: user.ownedFrames || [],
        equippedFrame: user.frame || null,
        ownedNameColors: user.ownedNameColors || [],
        equippedNameColor: user.nameColor || null,
        ownedProfilePictures: user.ownedProfilePictures || [],
        equippedProfilePicture: user.equippedProfilePicture || null,
        hellaCharacter: user.hellaCharacter || "man",
        hellaColor: user.hellaColor ?? null,
        ownedHellaItems: user.ownedHellaItems || [],
        hellaLoadout: { pet: user.hellaLoadout?.pet || null },
        hellaItems,
      },
    });
  } catch (err) {
    res.status(500).json({ success: false, message: "Server error" });
  }
};

exports.purchase = async (req, res) => {
  try {
    const { userId, itemId } = req.body;
    if (!userId || !itemId) {
      return res
        .status(400)
        .json({ success: false, message: "userId and itemId required" });
    }

    // Closed once draws replace the coin shop (AppSettings.draws.directBuy).
    if ((await AppSettings.getSettings()).draws?.directBuy === false) {
      return res.status(410).json({ success: false, error: "direct_buy_closed" });
    }

    const item = await ShopItem.findOne({ itemId, isActive: true });
    if (!item) {
      return res
        .status(404)
        .json({ success: false, message: "Item not found" });
    }

    // Pets are never sold for coins (they'll come from cards).
    if (isHellaType(item.type)) {
      return res.status(410).json({ success: false, error: "not_for_sale" });
    }

    // Map item type → the user array that tracks ownership of that cosmetic.
    const OWNED_FIELD = {
      nameColor: "ownedNameColors",
      profilePicture: "ownedProfilePictures",
      frame: "ownedFrames",
    };
    const ownedField = OWNED_FIELD[item.type] || "ownedFrames";

    // Atomic purchase: check balance >= price AND item not already owned
    const result = await User.findOneAndUpdate(
      {
        _id: userId,
        coins: { $gte: item.price },
        [ownedField]: { $ne: itemId },
      },
      { $inc: { coins: -item.price }, $addToSet: { [ownedField]: itemId } },
      { new: true },
    );

    if (!result) {
      // Determine the specific error
      const user = await User.findById(userId).select(
        "coins ownedFrames ownedNameColors ownedProfilePictures",
      );
      if (!user) {
        return res
          .status(404)
          .json({ success: false, message: "User not found" });
      }
      if ((user[ownedField] || []).includes(itemId)) {
        return res.status(400).json({ success: false, error: "already_owned" });
      }
      return res
        .status(400)
        .json({ success: false, error: "insufficient_coins" });
    }

    const META = {
      nameColor: { nameColorId: itemId, price: item.price },
      profilePicture: { profilePictureId: itemId, price: item.price },
      frame: { frameId: itemId, price: item.price },
    };
    await CoinTransaction.create({
      user: userId,
      amount: -item.price,
      balance: result.coins,
      type: "shop_purchase",
      meta: META[item.type] || META.frame,
    });

    const response = {
      success: true,
      newBalance: result.coins,
    };
    response[ownedField] = result[ownedField];
    console.info(
      `[Shop] Purchased: user=${userId} type=${item.type} item=${itemId} price=${item.price}`,
    );
    res.json(response);
  } catch (err) {
    res.status(500).json({ success: false, message: "Server error" });
  }
};

exports.equipNameColor = async (req, res) => {
  try {
    const { userId } = req.params;
    const { nameColor } = req.body; // string itemId, or null to unequip

    if (nameColor !== null && typeof nameColor !== "string") {
      return res
        .status(400)
        .json({ success: false, error: "nameColor must be string or null" });
    }

    const user = await User.findById(userId).select("ownedNameColors nameColor");
    if (!user) {
      return res.status(404).json({ success: false, error: "User not found" });
    }

    if (nameColor !== null && !(user.ownedNameColors || []).includes(nameColor)) {
      return res.status(400).json({ success: false, error: "Name color not owned" });
    }

    user.nameColor = nameColor;
    await user.save();
    console.info(`[Shop] Name color equipped: user=${userId} color=${nameColor}`);
    res.json({ success: true, equippedNameColor: nameColor });
  } catch (err) {
    res.status(500).json({ success: false, message: "Server error" });
  }
};

exports.equip = async (req, res) => {
  try {
    const { userId } = req.params;
    const { frame } = req.body;
    if (!frame) {
      return res
        .status(400)
        .json({ success: false, error: "frame is required" });
    }

    const user = await User.findById(userId).select("ownedFrames frame");
    if (!user) {
      return res.status(404).json({ success: false, error: "User not found" });
    }
    if (!user.ownedFrames.includes(frame)) {
      return res.status(400).json({ success: false, error: "Frame not owned" });
    }

    user.frame = frame;
    await user.save();

    res.json({ success: true, equippedFrame: frame });
  } catch (err) {
    res.status(500).json({ success: false, message: "Server error" });
  }
};

exports.equipProfilePicture = async (req, res) => {
  try {
    const { userId } = req.params;
    const { profilePicture } = req.body; // string itemId, or null to unequip

    if (profilePicture !== null && typeof profilePicture !== "string") {
      return res.status(400).json({
        success: false,
        error: "profilePicture must be string or null",
      });
    }

    const user = await User.findById(userId).select(
      "ownedProfilePictures equippedProfilePicture",
    );
    if (!user) {
      return res.status(404).json({ success: false, error: "User not found" });
    }

    if (
      profilePicture !== null &&
      !(user.ownedProfilePictures || []).includes(profilePicture)
    ) {
      return res
        .status(400)
        .json({ success: false, error: "Profile picture not owned" });
    }

    user.equippedProfilePicture = profilePicture;
    await user.save();
    console.info(
      `[Shop] Profile picture equipped: user=${userId} pic=${profilePicture}`,
    );
    res.json({ success: true, equippedProfilePicture: profilePicture });
  } catch (err) {
    res.status(500).json({ success: false, message: "Server error" });
  }
};

// PATCH { slot: "pet", itemId: string | null } — equip a الحلة cosmetic, or null to take it off.
exports.equipHella = async (req, res) => {
  try {
    const { userId } = req.params;
    const { slot, itemId } = req.body;
    if (!Object.values(HELLA_SLOT).includes(slot) || (itemId !== null && typeof itemId !== "string")) {
      return res.status(400).json({ success: false, error: "bad_request" });
    }

    if (itemId !== null) {
      const item = await ShopItem.findOne({ itemId }).select("type").lean();
      if (!item || HELLA_SLOT[item.type] !== slot) {
        return res.status(400).json({ success: false, error: "wrong_slot" });
      }
    }

    const field = `hellaLoadout.${slot}`;
    const lent = itemId !== null && activePromo(await AppSettings.getSettings())?.itemId === itemId;
    const user = await User.findOneAndUpdate(
      itemId === null || lent ? { _id: userId } : { _id: userId, ownedHellaItems: itemId },
      { $set: { [field]: itemId } },
      { new: true, projection: "hellaLoadout" },
    ).lean();
    if (!user) {
      const exists = await User.exists({ _id: userId });
      return res
        .status(exists ? 400 : 404)
        .json({ success: false, error: exists ? "not_owned" : "not_found" });
    }

    console.info(`[Shop] Hella equipped: user=${userId} ${slot}=${itemId}`);
    res.json({ success: true, hellaLoadout: { pet: user.hellaLoadout?.pet || null } });
  } catch (err) {
    res.status(500).json({ success: false, message: "Server error" });
  }
};
