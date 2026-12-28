// Shared parsing for admin list endpoints (paging, search, date range, sort)

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Room codes that start with the term
const roomRegex = (term) => ({ $regex: `^${escapeRegex(term.trim().toLowerCase())}` });

function paging(query, defaultLimit = 20) {
  const page = Math.max(parseInt(query.page) || 1, 1);
  const limit = Math.min(Math.max(parseInt(query.limit) || defaultLimit, 1), 100);
  return { page, limit, skip: (page - 1) * limit };
}

// Case-insensitive "contains" regex, or null for an empty term
function containsRegex(term) {
  const t = typeof term === "string" ? term.trim() : "";
  return t ? { $regex: escapeRegex(t), $options: "i" } : null;
}

// Start of the day: YYYY-MM-DD is a Khartoum day; a full ISO time is used as it is
const dayStart = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? Date.parse(`${v}T00:00:00+02:00`) : Date.parse(v));

// `to` is inclusive of that whole day
function dateRange(from, to) {
  const range = {};
  if (from && !isNaN(dayStart(from))) range.$gte = new Date(dayStart(from));
  if (to && !isNaN(dayStart(to))) range.$lt = new Date(dayStart(to) + 86400000);
  return Object.keys(range).length ? range : null;
}

// sort=field or sort=-field, limited to `allowed` (api name -> db path)
function sortSpec(sort, allowed, fallback) {
  if (typeof sort === "string" && sort) {
    const desc = sort.startsWith("-");
    const field = allowed[desc ? sort.slice(1) : sort];
    if (field) return { [field]: desc ? -1 : 1, _id: desc ? -1 : 1 };
  }
  return fallback;
}

module.exports = { escapeRegex, paging, containsRegex, roomRegex, dateRange, sortSpec };
