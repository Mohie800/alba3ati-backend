// Adds the launch pets as inactive shop items; switch each on in admin once its art is in the pack.
// Re-running never overwrites an item that already exists.
const mongoose = require("mongoose");
const config = require("../config/config");
const ShopItem = require("../api/models/shopItem.model");

// Pets are never sold for coins (they'll be cards); price only fills the required field.
const PETS = [
  { itemId: "pet_rooster", name: "ديك", rarity: "common", price: 800 },
  { itemId: "pet_goat", name: "غنماية", rarity: "common", price: 800 },
  { itemId: "pet_cat", name: "قطة", rarity: "rare", price: 1200 },
  { itemId: "pet_dog", name: "كلب", rarity: "rare", price: 1200 },
  { itemId: "pet_donkey", name: "جحش", rarity: "legendary", price: 1500 },
  { itemId: "pet_gazelle", name: "غزال", rarity: "legendary", price: 1500 },
];

async function seed() {
  try {
    await mongoose.connect(config.mongo.uri);
    for (const [i, p] of PETS.entries()) {
      const r = await ShopItem.updateOne(
        { itemId: p.itemId },
        { $setOnInsert: { ...p, type: "hellaPet", isActive: false, sortOrder: 500 + i } },
        { upsert: true },
      );
      console.log(`${p.itemId}: ${r.upsertedCount ? "added" : "already there"}`);
    }
    process.exit(0);
  } catch (err) {
    console.error("Seed failed:", err.message);
    process.exit(1);
  }
}

seed();
