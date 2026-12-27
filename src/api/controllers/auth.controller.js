const User = require("../models/user.model");
const BannedDevice = require("../models/bannedDevice.model");
const { changeName, nextNameChangeAt } = require("../services/nameChange.service");
const config = require("../../config/config");
const { recordNewUser } = require("../game/dailyStats.game");
const { verifyGoogleToken } = require("../../utils/google");
const { MIN_NAME, MAX_NAME, shortenName, hasLetters, accountName } = require("../../utils/playerName");
const {
  verifyAppleToken,
  canRevoke,
  exchangeAppleCode,
  revokeAppleToken,
} = require("../../utils/apple");
const {
  isDeviceNew,
  markDeviceSeen,
  linkReferral,
  ensureReferralCode,
} = require("../services/referral.service");
const { signUserToken, forgetUser } = require("../services/userToken.service");

const normalizeDeviceId = (id) => (id ? id.trim().toLowerCase() : null);

exports.register = async (req, res) => {
  try {
    const { deviceId, referralCode } = req.body;
    // Older apps allow 20 characters here.
    const name = shortenName(req.body.name);

    // Validate input
    if (!name) {
      return res.status(400).json({
        success: false,
        error: "Name is required",
      });
    }
    if (!hasLetters(name)) {
      return res.status(400).json({
        success: false,
        code: "NAME_NO_LETTERS",
        error: "الاسم لازم يكون فيه حروف، ما إيموجي بس",
      });
    }

    // Check if device is banned
    const normalizedDeviceId = normalizeDeviceId(deviceId);
    if (normalizedDeviceId) {
      const banned = await BannedDevice.findOne({
        deviceId: normalizedDeviceId,
      });
      if (banned) {
        // Check if ban has expired
        if (banned.expiresAt && banned.expiresAt < new Date()) {
          await BannedDevice.deleteOne({ _id: banned._id });
        } else {
          return res.status(403).json({
            success: false,
            code: "DEVICE_BANNED",
            error: "This device has been banned",
            reason: banned.reason,
            expiresAt: banned.expiresAt,
          });
        }
      }
    }

    const deviceIsNew = await isDeviceNew(normalizedDeviceId);

    // Create a new user
    const user = await User.create({
      name,
      deviceId: deviceId || null,
      authProvider: "guest",
      referralEligible: deviceIsNew,
    });
    recordNewUser();
    markDeviceSeen(normalizedDeviceId);
    ensureReferralCode(user).catch((err) =>
      console.error("ensureReferralCode error:", err),
    );

    // A bad code never blocks signup; the app shows `referral.reason`
    const referral = referralCode
      ? await linkReferral(user, referralCode).catch((err) => {
          console.error("linkReferral error:", err);
          return { ok: false, reason: "ERROR" };
        })
      : null;

    // Respond with user data and token
    res.status(201).json({
      success: true,
      data: {
        user: {
          id: user._id,
          name: user.name,
          createdAt: user.createdAt,
        },
        token: signUserToken(user),
        referral,
      },
    });
  } catch (error) {
    console.error("Registration error:", error);

    // Handle duplicate key errors (e.g., if email is added later and made unique)
    if (error.code === 11000) {
      return res.status(400).json({
        success: false,
        error: "User already exists",
      });
    }

    res.status(500).json({
      success: false,
      error: "Registration failed. Please try again.",
    });
  }
};

exports.deleteAccount = async (req, res) => {
  try {
    const { userId, deviceId } = req.body;

    if (!userId) {
      return res
        .status(400)
        .json({ success: false, error: "userId is required" });
    }

    const user = await User.findById(userId).select("+appleRefreshToken");
    if (!user) {
      return res.status(404).json({ success: false, error: "User not found" });
    }

    // Verify device ID matches (guests only: the others can sign in on several devices)
    if (user.authProvider === "guest") {
      const normalizedDeviceId = normalizeDeviceId(deviceId);
      if (
        normalizedDeviceId &&
        user.deviceId &&
        normalizeDeviceId(user.deviceId) !== normalizedDeviceId
      ) {
        return res
          .status(403)
          .json({ success: false, error: "Device mismatch" });
      }
    }

    // Delete all user-related data
    const Contact = require("../models/contact.model");
    const Report = require("../models/report.model");
    const Notification = require("../models/notification.model");
    const Friendship = require("../models/friendship.model");

    // Find accepted friendships to decrement friendCount on the other party
    const acceptedFriendships = await Friendship.find({
      status: "accepted",
      $or: [{ requester: userId }, { recipient: userId }],
    }).lean();

    const friendUserIds = acceptedFriendships.map((f) => {
      return f.requester.toString() === userId
        ? f.recipient.toString()
        : f.requester.toString();
    });

    // Must run while the User doc still exists so their room entries match.
    const { removeUserFromActiveRooms } = require("./room.controller");
    await removeUserFromActiveRooms(req.app.get("io"), userId);

    await Promise.all([
      // Delete user's contacts/messages
      Contact.deleteMany({ player: userId }),
      // Delete reports filed by this user
      Report.deleteMany({ reporter: userId }),
      // Remove user from notification recipients
      Notification.updateMany(
        { recipients: userId },
        { $pull: { recipients: userId } },
      ),
      // Delete all friendship records involving this user
      Friendship.deleteMany({
        $or: [{ requester: userId }, { recipient: userId }],
      }),
      // Decrement friendCount on all friends
      ...(friendUserIds.length > 0
        ? [
            User.updateMany(
              { _id: { $in: friendUserIds } },
              { $inc: { friendCount: -1 } },
            ),
          ]
        : []),
      // Delete the user
      User.findByIdAndDelete(userId),
      require("../game/gameRecord.game").forgetPlayer(userId),
    ]);

    forgetUser(userId);
    if (user.appleRefreshToken) {
      revokeAppleToken(user.appleRefreshToken).catch((err) =>
        console.error("Apple token revoke error:", err.message),
      );
    }
    res.json({
      success: true,
      message: "Account and all associated data deleted",
    });
  } catch (error) {
    console.error("Delete account error:", error);
    res.status(500).json({ success: false, error: "Failed to delete account" });
  }
};

exports.updateCharacter = async (req, res) => {
  try {
    const { userId, character } = req.body;
    if (!userId || !["man", "woman"].includes(character))
      return res.status(400).json({ success: false, error: "userId and a valid character are required" });
    const user = await User.findByIdAndUpdate(userId, { hellaCharacter: character }, { new: true });
    if (!user) return res.status(404).json({ success: false, error: "User not found" });
    res.json({ success: true, data: { hellaCharacter: user.hellaCharacter } });
  } catch (error) {
    res.status(500).json({ success: false, error: "Failed to update character" });
  }
};

exports.updateName = async (req, res) => {
  try {
    const { userId, name } = req.body;

    if (!userId || typeof name !== "string" || !name.trim()) {
      return res.status(400).json({
        success: false,
        error: "userId and name are required",
      });
    }

    const existing = await User.findById(userId);
    if (!existing) {
      return res.status(404).json({ success: false, error: "User not found" });
    }

    // A name from before the limits may be saved again unchanged.
    if (name.trim().length < MIN_NAME && name.trim() !== existing.name) {
      return res.status(400).json({
        success: false,
        code: "NAME_TOO_SHORT",
        error: `الاسم لازم يكون ${MIN_NAME} حروف أو أكتر`,
      });
    }
    if (!hasLetters(name) && name.trim() !== existing.name) {
      return res.status(400).json({
        success: false,
        code: "NAME_NO_LETTERS",
        error: "الاسم لازم يكون فيه حروف، ما إيموجي بس",
      });
    }
    if (name.trim().length > MAX_NAME && name.trim() !== existing.name) {
      return res.status(400).json({
        success: false,
        code: "NAME_TOO_LONG",
        error: `الاسم لازم يكون ${MAX_NAME} حرف أو أقل`,
      });
    }

    const { user, nextChangeAt, locked } = await changeName(existing, name.trim());
    if (locked) {
      return res.status(409).json({
        success: false,
        code: "NAME_LOCKED",
        error: "تقدر تغيّر اسمك مرة واحدة كل 30 يوم",
        data: { nextChangeAt },
      });
    }

    res.json({
      success: true,
      data: { user: { id: user._id, name: user.name }, nextChangeAt },
    });
  } catch (error) {
    console.error("Update name error:", error);
    res.status(500).json({ success: false, error: "Failed to update name" });
  }
};

// GET /api/auth/name-change?userId= : when the name can change again (null = now)
exports.getNameChange = async (req, res) => {
  try {
    if (!require("mongoose").isValidObjectId(req.query.userId)) {
      return res.status(400).json({ success: false, error: "userId is required" });
    }
    res.json({ success: true, data: { nextChangeAt: await nextNameChangeAt(req.query.userId) } });
  } catch (error) {
    console.error("Name change check error:", error);
    res.status(500).json({ success: false, error: "Failed to check name change" });
  }
};

exports.checkBan = async (req, res) => {
  try {
    const { deviceId } = req.query;

    if (!deviceId) {
      return res
        .status(400)
        .json({ success: false, error: "deviceId is required" });
    }

    const banned = await BannedDevice.findOne({
      deviceId: normalizeDeviceId(deviceId),
    });

    if (banned && banned.expiresAt && banned.expiresAt < new Date()) {
      await BannedDevice.deleteOne({ _id: banned._id });
      return res.json({ success: true, data: { banned: false, reason: null } });
    }

    res.json({
      success: true,
      data: {
        banned: !!banned,
        reason: banned ? banned.reason : null,
        expiresAt: banned ? banned.expiresAt : null,
      },
    });
  } catch (error) {
    console.error("Check ban error:", error);
    res.status(500).json({ success: false, error: "Server error" });
  }
};

exports.googleRegister = async (req, res) => {
  try {
    const { idToken, deviceId } = req.body;

    if (!idToken) {
      return res
        .status(400)
        .json({ success: false, error: "idToken is required" });
    }

    const payload = await verifyGoogleToken(idToken);
    const email = payload.email ? payload.email.trim().toLowerCase() : null;

    // Check if Google account is already linked
    const existingUser = await User.findOne({
      $or: [{ googleId: payload.googleId }, ...(email ? [{ email }] : [])],
    });
    if (existingUser) {
      return res.status(409).json({
        success: false,
        code: "ALREADY_LINKED",
        error: "هذا الحساب مرتبط بالفعل، قم بتسجيل الدخول",
      });
    }

    // Check device ban
    const normalizedDeviceId = normalizeDeviceId(deviceId);
    if (normalizedDeviceId) {
      const banned = await BannedDevice.findOne({
        deviceId: normalizedDeviceId,
      });
      if (banned) {
        if (banned.expiresAt && banned.expiresAt < new Date()) {
          await BannedDevice.deleteOne({ _id: banned._id });
        } else {
          return res.status(403).json({
            success: false,
            code: "DEVICE_BANNED",
            error: "This device has been banned",
            reason: banned.reason,
            expiresAt: banned.expiresAt,
          });
        }
      }
    }

    const deviceIsNew = await isDeviceNew(normalizedDeviceId);
    const user = await User.create({
      name: accountName(payload.name),
      email: email || undefined,
      googleId: payload.googleId,
      profilePicture: payload.picture,
      authProvider: "google",
      deviceId: normalizedDeviceId,
      referralEligible: deviceIsNew,
    });
    recordNewUser();
    markDeviceSeen(normalizedDeviceId);
    ensureReferralCode(user).catch((err) =>
      console.error("ensureReferralCode error:", err),
    );

    res.status(201).json({
      success: true,
      data: {
        user: {
          id: user._id,
          name: user.name,
          email: user.email,
          authProvider: user.authProvider,
          createdAt: user.createdAt,
        },
        token: signUserToken(user),
        // App shows the optional code step only when a code could still be accepted
        canEnterReferral: deviceIsNew,
      },
    });
  } catch (error) {
    console.error("Google register error:", error);
    if (error.code === 11000) {
      return res.status(409).json({
        success: false,
        code: "ALREADY_LINKED",
        error: "هذا الحساب مرتبط بالفعل، قم بتسجيل الدخول",
      });
    }
    res.status(500).json({ success: false, error: "حدث خطأ، حاول مرة أخرى" });
  }
};

exports.googleLogin = async (req, res) => {
  try {
    const { idToken, deviceId } = req.body;

    if (!idToken) {
      return res
        .status(400)
        .json({ success: false, error: "idToken is required" });
    }

    const payload = await verifyGoogleToken(idToken);
    const email = payload.email ? payload.email.trim().toLowerCase() : null;

    let user = await User.findOne({ googleId: payload.googleId });

    // Fall back to matching by verified email. This handles the case where an
    // admin set/changed the account's email (or the user signs in from a Google
    // account whose googleId isn't stored yet): if Google has verified that the
    // user owns an email matching the stored one, adopt this Google identity
    // onto that account so they can sign in. A verified email belongs to exactly
    // one Google account, so this can't let a different person take over.
    let adopted = false;
    if (!user && email && payload.emailVerified) {
      user = await User.findOne({ email });
      if (user) {
        user.googleId = payload.googleId;
        if (payload.picture) user.profilePicture = payload.picture;
        user.authProvider = "google";
        adopted = true;
      }
    }

    if (!user) {
      return res.status(404).json({
        success: false,
        code: "NOT_FOUND",
        error: "لم يتم العثور على حساب، قم بالتسجيل أولاً",
      });
    }

    // Update deviceId
    const normalizedDeviceId = normalizeDeviceId(deviceId);
    if (normalizedDeviceId) {
      user.deviceId = normalizedDeviceId;
      markDeviceSeen(normalizedDeviceId);
    }

    if (adopted || normalizedDeviceId) {
      try {
        await user.save();
      } catch (err) {
        if (err.code === 11000) {
          // The googleId we tried to adopt is already linked to another user.
          return res.status(409).json({
            success: false,
            code: "ALREADY_LINKED",
            error: "هذا الحساب مرتبط بحساب آخر",
          });
        }
        throw err;
      }
    }

    // Check device ban
    if (normalizedDeviceId) {
      const banned = await BannedDevice.findOne({
        deviceId: normalizedDeviceId,
      });
      if (banned) {
        if (banned.expiresAt && banned.expiresAt < new Date()) {
          await BannedDevice.deleteOne({ _id: banned._id });
        } else {
          return res.status(403).json({
            success: false,
            code: "DEVICE_BANNED",
            error: "This device has been banned",
            reason: banned.reason,
            expiresAt: banned.expiresAt,
          });
        }
      }
    }

    res.json({
      success: true,
      data: {
        user: {
          id: user._id,
          name: user.name,
          email: user.email,
          authProvider: user.authProvider,
          createdAt: user.createdAt,
        },
        token: signUserToken(user),
      },
    });
  } catch (error) {
    console.error("Google login error:", error);
    res.status(500).json({ success: false, error: "حدث خطأ، حاول مرة أخرى" });
  }
};

exports.linkGoogle = async (req, res) => {
  try {
    const { userId, idToken } = req.body;

    if (!userId || !idToken) {
      return res
        .status(400)
        .json({ success: false, error: "userId and idToken are required" });
    }

    const payload = await verifyGoogleToken(idToken);
    const email = payload.email ? payload.email.trim().toLowerCase() : null;

    // Check if Google account is already linked to another user
    const existingUser = await User.findOne({
      $or: [{ googleId: payload.googleId }, ...(email ? [{ email }] : [])],
      _id: { $ne: userId },
    });
    if (existingUser) {
      return res.status(409).json({
        success: false,
        code: "ALREADY_LINKED",
        error: "هذا الحساب مرتبط بحساب آخر",
      });
    }

    const user = await User.findById(userId);
    if (!user) {
      return res.status(404).json({ success: false, error: "User not found" });
    }

    if (user.authProvider === "google") {
      return res.status(400).json({
        success: false,
        code: "ALREADY_LINKED",
        error: "حسابك مرتبط بالفعل بحساب Google",
      });
    }

    // Link Google account in-place (preserves _id, stats, everything)
    user.googleId = payload.googleId;
    user.email = email;
    user.profilePicture = payload.picture;
    user.authProvider = "google";
    await user.save();

    res.json({
      success: true,
      data: {
        user: {
          id: user._id,
          name: user.name,
          email: user.email,
          authProvider: user.authProvider,
        },
      },
    });
  } catch (error) {
    console.error("Link Google error:", error);
    if (error.code === 11000) {
      return res.status(409).json({
        success: false,
        code: "ALREADY_LINKED",
        error: "هذا الحساب مرتبط بحساب آخر",
      });
    }
    res.status(500).json({ success: false, error: "حدث خطأ، حاول مرة أخرى" });
  }
};

const activeBan = async (deviceId) => {
  const ban = deviceId ? await BannedDevice.findOne({ deviceId }) : null;
  if (!ban || (ban.expiresAt && ban.expiresAt < new Date())) return null;
  return ban;
};

// Apple's code works once and for 5 minutes, so it is exchanged at every sign-in.
const saveAppleToken = async (userId, code) => {
  if (!code) return;
  if (!canRevoke()) return console.warn("Apple key not set: token not saved for revoking");
  try {
    const appleRefreshToken = await exchangeAppleCode(code);
    if (appleRefreshToken) await User.updateOne({ _id: userId }, { $set: { appleRefreshToken } });
  } catch (err) {
    console.error("Apple code exchange error:", err.message);
  }
};

const appleError = (res, error, label) => {
  if (error.code === 11000) {
    return res.status(409).json({
      success: false,
      code: "ALREADY_LINKED",
      error: "هذا الحساب مرتبط بحساب آخر",
    });
  }
  console.error(`${label} error:`, error.message);
  const badToken = ["JsonWebTokenError", "TokenExpiredError", "NotBeforeError"].includes(error.name);
  res.status(badToken ? 401 : 500).json({
    success: false,
    code: badToken ? "BAD_APPLE_TOKEN" : undefined,
    error: "حدث خطأ، حاول مرة أخرى",
  });
};

exports.appleContinue = async (req, res) => {
  try {
    const { identityToken, authorizationCode, name, deviceId } = req.body;
    if (!identityToken) {
      return res.status(400).json({ success: false, error: "identityToken is required" });
    }

    const { appleId, email } = await verifyAppleToken(identityToken);
    const device = normalizeDeviceId(deviceId);
    const ban = await activeBan(device);
    if (ban) {
      return res.status(403).json({
        success: false,
        code: "DEVICE_BANNED",
        error: "This device has been banned",
        reason: ban.reason,
        expiresAt: ban.expiresAt,
      });
    }

    let user = await User.findOne({ appleId });
    if (!user && email) {
      // Same verified email as a Google account: one player, one account.
      user = await User.findOne({ email });
      if (user) {
        user.appleId = appleId;
        if (user.authProvider === "guest") user.authProvider = "apple";
      }
    }

    const isNew = !user;
    const deviceIsNew = isNew && (await isDeviceNew(device));
    if (isNew) {
      user = await User.create({
        name: accountName(name),
        email: email || undefined,
        appleId,
        authProvider: "apple",
        deviceId: device,
        referralEligible: deviceIsNew,
      });
      recordNewUser();
      ensureReferralCode(user).catch((err) => console.error("ensureReferralCode error:", err));
    } else {
      if (device) user.deviceId = device;
      await user.save();
    }
    if (device) markDeviceSeen(device);
    saveAppleToken(user._id, authorizationCode);

    res.status(isNew ? 201 : 200).json({
      success: true,
      data: {
        user: {
          id: user._id,
          name: user.name,
          email: user.email,
          authProvider: user.authProvider,
          createdAt: user.createdAt,
        },
        token: signUserToken(user),
        isNew,
        canEnterReferral: deviceIsNew,
      },
    });
  } catch (error) {
    appleError(res, error, "Apple sign-in");
  }
};

exports.linkApple = async (req, res) => {
  try {
    const { identityToken, authorizationCode } = req.body;
    if (!identityToken) {
      return res.status(400).json({ success: false, error: "identityToken is required" });
    }

    const { appleId, email } = await verifyAppleToken(identityToken);
    const user = await User.findById(req.userId);
    if (!user) {
      return res.status(404).json({ success: false, error: "User not found" });
    }
    const taken = await User.findOne({
      $or: [{ appleId }, ...(email ? [{ email }] : [])],
      _id: { $ne: user._id },
    });
    if (taken || user.authProvider !== "guest") {
      return res.status(409).json({
        success: false,
        code: "ALREADY_LINKED",
        error: taken ? "هذا الحساب مرتبط بحساب آخر" : "حسابك مرتبط بالفعل",
      });
    }

    user.appleId = appleId;
    if (email) user.email = email;
    user.authProvider = "apple";
    await user.save();
    saveAppleToken(user._id, authorizationCode);

    res.json({
      success: true,
      data: {
        user: {
          id: user._id,
          name: user.name,
          email: user.email,
          authProvider: user.authProvider,
        },
      },
    });
  } catch (error) {
    appleError(res, error, "Link Apple");
  }
};

// A token for a player who logged in before tokens existed: proven by the device the account was made on.
exports.session = async (req, res) => {
  try {
    const { userId, deviceId } = req.body;
    if (!userId || !require("mongoose").isValidObjectId(userId)) {
      return res.status(400).json({ success: false, code: "BAD_REQUEST", error: "userId is required" });
    }
    const user = await User.findById(userId).select("deviceId authProvider tokenVersion");
    if (!user) {
      return res.status(404).json({ success: false, code: "NOT_FOUND", error: "User not found" });
    }
    const stored = normalizeDeviceId(user.deviceId);
    // No device on record: guests make a new account, Google users sign in again.
    if (!stored) {
      return res.status(409).json({ success: false, code: "NO_DEVICE", authProvider: user.authProvider });
    }
    const device = normalizeDeviceId(deviceId);
    if (stored !== device) {
      return res.status(403).json({ success: false, code: "DEVICE_MISMATCH", authProvider: user.authProvider });
    }
    const banned = await BannedDevice.findOne({ deviceId: device });
    if (banned && !(banned.expiresAt && banned.expiresAt < new Date())) {
      return res.status(403).json({
        success: false,
        code: "DEVICE_BANNED",
        reason: banned.reason,
        expiresAt: banned.expiresAt,
      });
    }
    res.json({ success: true, data: { token: signUserToken(user) } });
  } catch (error) {
    console.error("Session error:", error);
    res.status(500).json({ success: false, error: "Server error" });
  }
};
