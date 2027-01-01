const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const config = require("../../config/config");

// Tied to the stored hash, so changing the password ends every older session.
const passwordStamp = (admin) =>
  crypto.createHmac("sha256", config.jwtSecret).update(admin.passwordHash).digest("hex").slice(0, 32);

const signAdminToken = (admin, expiresIn = "7d") =>
  jwt.sign({ adminId: admin._id, pw: passwordStamp(admin) }, config.jwtSecret, { expiresIn });

module.exports = { passwordStamp, signAdminToken };
