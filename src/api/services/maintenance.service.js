const AppSettings = require("../models/appSettings.model");
const { MAINTENANCE_BYPASS_USER_IDS } = require("../../utils/constants");

/** { message } while maintenance keeps this user out of new games, else null. */
const maintenanceFor = async (userId) => {
  const settings = await AppSettings.getSettings();
  if (!settings.maintenanceMode || MAINTENANCE_BYPASS_USER_IDS.has(String(userId || ""))) return null;
  return { message: settings.maintenanceMessage };
};

/** Tells the player and returns true when maintenance stops them. */
const refuseForMaintenance = async (socket, userId) => {
  const notice = await maintenanceFor(userId);
  if (notice) socket.emit("maintenanceMode", notice);
  return !!notice;
};

module.exports = { maintenanceFor, refuseForMaintenance };
