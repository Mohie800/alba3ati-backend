// الحلة cosmetics (plans/hella-coins.md). The itemId names the pack art: "pet_goat" draws pet-goat-<frame>.

const HELLA_SLOT = { hellaPet: "pet" }; // ShopItem type → hellaLoadout slot
const HELLA_TYPES = Object.keys(HELLA_SLOT);
const isHellaType = (type) => HELLA_TYPES.includes(type);

// Pets: what two of a kind do when their owners meet (picked at random), and how long the app plays it.
// Kinds not listed just pass each other.
const PET_MEETS = { goat: ["greet", "greet", "fight"] };
const PET_MEET_MS = { greet: 4500, fight: 7500 };
const petKind = (itemId) => (itemId ? itemId.replace(/^pet_/, "") : null);

module.exports = { HELLA_SLOT, HELLA_TYPES, isHellaType, PET_MEETS, PET_MEET_MS, petKind };
