const bcrypt = require("bcrypt");
const Admin = require("../models/admin.model");
const { signAdminToken } = require("../services/adminToken.service");

exports.login = async (req, res) => {
  try {
    const { username, password } = req.body;

    if (!username || !password) {
      return res.status(400).json({ success: false, message: "Username and password required" });
    }

    if (typeof username !== "string" || typeof password !== "string") {
      return res.status(400).json({ success: false, message: "Invalid username or password" });
    }

    const admin = await Admin.findOne({ username });
    if (!admin) {
      return res.status(401).json({ success: false, message: "Invalid credentials" });
    }

    const isMatch = await bcrypt.compare(password, admin.passwordHash);
    if (!isMatch) {
      return res.status(401).json({ success: false, message: "Invalid credentials" });
    }

    const token = signAdminToken(admin);

    res.json({
      success: true,
      data: {
        token,
        admin: { id: admin._id, username: admin.username },
      },
    });
  } catch (err) {
    res.status(500).json({ success: false, message: "Server error" });
  }
};

exports.getProfile = async (req, res) => {
  try {
    const admin = await Admin.findById(req.admin.id).select("-passwordHash");
    if (!admin) {
      return res.status(404).json({ success: false, message: "Admin not found" });
    }
    res.json({ success: true, data: { admin } });
  } catch (err) {
    res.status(500).json({ success: false, message: "Server error" });
  }
};
