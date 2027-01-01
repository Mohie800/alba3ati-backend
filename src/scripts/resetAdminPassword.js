// Run from the backend folder; also works piped over ssh into `node -`.
const path = require("path");
const fromRoot = (p) => require(path.join(process.cwd(), p));
const crypto = require("crypto");
const mongoose = fromRoot("node_modules/mongoose");
const bcrypt = fromRoot("node_modules/bcrypt");
const config = fromRoot("src/config/config");
const Admin = fromRoot("src/api/models/admin.model");

async function resetAdminPassword() {
  try {
    await mongoose.connect(config.mongo.uri);
    const admin = await Admin.findOne({ username: "admin" });
    if (!admin) throw new Error('No admin user called "admin"');

    const password = crypto.randomBytes(18).toString("base64url");
    admin.passwordHash = await bcrypt.hash(password, 12);
    await admin.save();

    console.log(`\nUsername: admin\nNew password: ${password}\n\nSave it now, it is not shown again.`);
  } catch (err) {
    console.error("Reset failed, password not confirmed changed:", err.message);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
}

resetAdminPassword();
