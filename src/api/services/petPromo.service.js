// A pet lent to every player for a set window (AppSettings.petPromo), then taken back.
const AppSettings = require("../models/appSettings.model");
const User = require("../models/user.model");
const { sendPushNotification } = require("./pushNotification.service");

const CHECK_MS = 60 * 1000;
const sameTime = (a, b) => !!a && !!b && new Date(a).getTime() === new Date(b).getTime();

/** The promo running at `now`: { itemId, startsAt, endsAt }, or null. */
function activePromo(settings, now = Date.now()) {
  const p = settings?.petPromo;
  if (!p?.itemId || !p.startsAt || !p.endsAt) return null;
  const start = new Date(p.startsAt).getTime();
  const end = new Date(p.endsAt).getTime();
  return now >= start && now < end ? { itemId: p.itemId, startsAt: p.startsAt, endsAt: p.endsAt } : null;
}

// Flag first, so a restart or a second server can never push or clear twice.
const claim = async (field, value) => {
  const r = await AppSettings.updateOne(
    { [`petPromo.${field}`]: { $ne: value } },
    { $set: { [`petPromo.${field}`]: value } },
  );
  AppSettings.clearCache();
  return r.modifiedCount > 0;
};

async function runPetPromo(now = Date.now()) {
  const settings = await AppSettings.getSettings();
  const p = settings.petPromo;
  if (!p?.startsAt || !p.endsAt) return;

  if (activePromo(settings, now) && !sameTime(p.pushedFor, p.startsAt) && (await claim("pushedFor", p.startsAt))) {
    console.info(`[PetPromo] started: ${p.itemId} until ${new Date(p.endsAt).toISOString()}`);
    sendPushNotification({
      title: "هدية ليك 🐐",
      body: "الغنماية مجاناً جربها لفترة محدودة، بتلقاها في دولابك",
      data: { type: "pet_promo", itemId: p.itemId },
      type: "broadcast",
    }).catch((err) => console.error("[PetPromo] push error:", err));
  }

  if (now >= new Date(p.endsAt).getTime() && !sameTime(p.clearedFor, p.endsAt) && (await claim("clearedFor", p.endsAt))) {
    const r = await User.updateMany(
      { "hellaLoadout.pet": p.itemId, ownedHellaItems: { $ne: p.itemId } },
      { $set: { "hellaLoadout.pet": null } },
    );
    console.info(`[PetPromo] ended: ${p.itemId} taken off ${r.modifiedCount} players`);
  }
}

function startPetPromo() {
  const run = () => runPetPromo().catch((err) => console.error("[PetPromo] error:", err));
  run();
  setInterval(run, CHECK_MS).unref();
}

module.exports = { activePromo, runPetPromo, startPetPromo };
