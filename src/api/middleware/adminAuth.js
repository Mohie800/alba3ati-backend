const jwt = require("jsonwebtoken");
const config = require("../../config/config");
const Admin = require("../models/admin.model");
const { passwordStamp } = require("../services/adminToken.service");

const adminAuth = async (req, res, next) => {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return res.status(401).json({ success: false, message: "No token provided" });
  }

  let decoded;
  try {
    decoded = jwt.verify(authHeader.split(" ")[1], config.jwtSecret);
  } catch (err) {
    return res.status(401).json({ success: false, message: "Invalid token" });
  }
  if (!decoded.adminId || !decoded.pw) {
    return res.status(401).json({ success: false, message: "Invalid token" });
  }

  try {
    const admin = await Admin.findById(decoded.adminId).select("passwordHash").lean();
    if (!admin || decoded.pw !== passwordStamp(admin)) {
      return res.status(401).json({ success: false, message: "Session expired" });
    }
  } catch (err) {
    // Not a 401: the dashboard logs out on those.
    return res.status(500).json({ success: false, message: "Server error" });
  }

  req.admin = { id: decoded.adminId };
  next();
};

module.exports = adminAuth;
