const crypto = require("crypto");

function nowIso() {
  return new Date().toISOString();
}

function ensureCards(store) {
  if (!Array.isArray(store.cards)) {
    store.cards = [];
  }
  return store.cards;
}

function normalizeCardCode(value) {
  return String(value || "")
    .trim()
    .replace(/\s+/g, "")
    .toUpperCase();
}

function validateCardCode(code) {
  if (!code) {
    throw new Error("card code is required");
  }

  if (!/^[A-Z0-9_-]{6,64}$/.test(code)) {
    throw new Error("card code must be 6-64 chars and use only letters, numbers, _ or -");
  }
}

function buildCardPublicView(card) {
  return {
    id: card.id,
    code: card.code,
    status: card.status,
    createdAt: card.createdAt,
    updatedAt: card.updatedAt || card.createdAt,
    allocatedAt: card.allocatedAt || null,
    usedAt: card.usedAt || null,
    usedByOrderId: card.usedByOrderId || null,
    usedCountryCode: card.usedCountryCode || null,
    supplierReference: card.supplierReference || null,
    lastError: card.lastError || null
  };
}

function compareCards(left, right) {
  const statusWeight = {
    unused: 0,
    allocating: 1,
    used: 2
  };

  const leftWeight = statusWeight[left.status] ?? 9;
  const rightWeight = statusWeight[right.status] ?? 9;
  if (leftWeight !== rightWeight) {
    return leftWeight - rightWeight;
  }

  const leftTime = new Date(left.updatedAt || left.createdAt || 0).getTime();
  const rightTime = new Date(right.updatedAt || right.createdAt || 0).getTime();
  return rightTime - leftTime;
}

function listCards(store, limit = 200) {
  return ensureCards(store)
    .slice()
    .sort(compareCards)
    .slice(0, limit)
    .map(buildCardPublicView);
}

function buildCardStats(cards = []) {
  return {
    total: cards.length,
    unused: cards.filter((card) => card.status === "unused").length,
    allocating: cards.filter((card) => card.status === "allocating").length,
    used: cards.filter((card) => card.status === "used").length
  };
}

function findCardById(store, id) {
  return ensureCards(store).find((card) => card.id === id) || null;
}

function findCardByCode(store, rawCode) {
  const code = normalizeCardCode(rawCode);
  if (!code) {
    return null;
  }

  return ensureCards(store).find((card) => card.code === code) || null;
}

function createCardRecord(code) {
  const timestamp = nowIso();

  return {
    id: crypto.randomUUID(),
    code,
    status: "unused",
    createdAt: timestamp,
    updatedAt: timestamp,
    allocatedAt: null,
    usedAt: null,
    usedByOrderId: null,
    usedCountryCode: null,
    supplierReference: null,
    lastError: null
  };
}

function addCard(store, rawCode) {
  const cards = ensureCards(store);
  const code = normalizeCardCode(rawCode);
  validateCardCode(code);

  if (cards.some((card) => card.code === code)) {
    throw new Error("card code already exists");
  }

  const card = createCardRecord(code);
  cards.unshift(card);
  return card;
}

function removeCard(store, rawCode) {
  const cards = ensureCards(store);
  const code = normalizeCardCode(rawCode);
  const index = cards.findIndex((card) => card.code === code);

  if (index === -1) {
    throw new Error("card code not found");
  }

  const [removed] = cards.splice(index, 1);
  return removed;
}

function buildRandomCardCode(existingCodes, prefix, codeLength) {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const normalizedPrefix = normalizeCardCode(prefix);
  const size = Math.max(6, Math.min(32, Math.floor(Number(codeLength) || 10)));
  let candidate = "";

  do {
    let suffix = "";
    while (suffix.length < size) {
      suffix += alphabet[Math.floor(Math.random() * alphabet.length)];
    }

    candidate = normalizedPrefix ? `${normalizedPrefix}-${suffix}` : suffix;
  } while (existingCodes.has(candidate));

  existingCodes.add(candidate);
  return candidate;
}

function generateCards(store, options = {}) {
  const cards = ensureCards(store);
  const count = Math.max(1, Math.min(200, Math.floor(Number(options.count) || 1)));
  const prefix = options.prefix || "";
  const codeLength = options.codeLength;
  const existingCodes = new Set(cards.map((card) => card.code));
  const created = [];

  for (let index = 0; index < count; index += 1) {
    const card = createCardRecord(buildRandomCardCode(existingCodes, prefix, codeLength));
    cards.unshift(card);
    created.push(card);
  }

  return created;
}

function reserveCard(card, options = {}) {
  const allowUsed = Boolean(options.allowUsed);
  if (!card) {
    return false;
  }

  if (!(card.status === "unused" || (allowUsed && card.status === "used"))) {
    return false;
  }

  card.previousStatus = card.status;
  card.status = "allocating";
  card.allocatedAt = nowIso();
  card.updatedAt = card.allocatedAt;
  card.lastError = null;
  return true;
}

function releaseCard(card, reason = "") {
  if (!card) {
    return;
  }

  const restoreUsed = card.previousStatus === "used" || Boolean(card.usedByOrderId && card.usedAt);
  card.status = restoreUsed ? "used" : "unused";
  card.allocatedAt = null;
  card.updatedAt = nowIso();
  card.lastError = reason || null;
  delete card.previousStatus;
}

function markCardUsed(card, order) {
  if (!card) {
    return;
  }

  const timestamp = nowIso();
  card.status = "used";
  card.usedAt = timestamp;
  card.updatedAt = timestamp;
  card.usedByOrderId = order?.id || null;
  card.usedCountryCode = order?.countryCode || null;
  card.supplierReference = order?.supplier?.upstreamOrderId || null;
  card.lastError = null;
  delete card.previousStatus;
}

function repairCards(cards = [], options = {}) {
  const staleAllocatingMs = Math.max(60_000, Number(options.staleAllocatingMs || 10 * 60 * 1000));
  const now = Date.now();
  let repairedCount = 0;

  for (const card of cards) {
    if (!card) {
      continue;
    }

    let changed = false;
    const updatedAt = new Date(card.updatedAt || card.allocatedAt || card.createdAt || 0).getTime();
    const shouldRestoreUsed = Boolean(card.usedByOrderId && card.usedAt);

    if (card.status === "allocating" && updatedAt && now - updatedAt >= staleAllocatingMs) {
      card.status = shouldRestoreUsed ? "used" : "unused";
      card.allocatedAt = null;
      card.updatedAt = nowIso();
      card.lastError = card.lastError || "Recovered from stale allocating state.";
      delete card.previousStatus;
      changed = true;
    }

    if (card.status === "unused" && shouldRestoreUsed) {
      card.status = "used";
      card.updatedAt = nowIso();
      delete card.previousStatus;
      changed = true;
    }

    if (changed) {
      repairedCount += 1;
    }
  }

  return repairedCount;
}

module.exports = {
  addCard,
  buildCardPublicView,
  buildCardStats,
  ensureCards,
  findCardByCode,
  findCardById,
  generateCards,
  listCards,
  markCardUsed,
  normalizeCardCode,
  repairCards,
  removeCard,
  releaseCard,
  reserveCard
};
