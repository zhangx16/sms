const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const { loadStore, saveStore, resetStore, withStoreLock } = require("./lib/store");
const {
  addCard,
  buildCardStats,
  findCardByCode,
  findCardById,
  generateCards,
  listCards,
  markCardUsed,
  repairCards,
  removeCard,
  releaseCard,
  reserveCard
} = require("./lib/card-service");
const grizzlyProvider = require("./lib/grizzly-provider");
const {
  buildCatalog,
  buildOrderPublicView,
  buildStats,
  cancelOrder,
  createOrder,
  getRecentSyncLogs,
  parseJsonBody,
  releaseOrderForRetry,
  sanitizeCountryCreate,
  sanitizeCountryUpdate,
  sanitizeRuleUpdate,
  sendJson,
  sendText,
  serveStatic,
  syncActiveOrders
} = require("./lib/order-service");

function loadEnvFile(filePath) {
  if (!fs.existsSync(filePath)) {
    return;
  }

  const lines = fs.readFileSync(filePath, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) {
      continue;
    }

    const separatorIndex = trimmed.indexOf("=");
    if (separatorIndex <= 0) {
      continue;
    }

    const key = trimmed.slice(0, separatorIndex).trim();
    const value = trimmed.slice(separatorIndex + 1).trim();
    if (key && process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

loadEnvFile(path.join(__dirname, ".env"));

const host = process.env.HOST || "127.0.0.1";
const port = Number(process.env.PORT || 32080);
const adminToken = process.env.ADMIN_TOKEN || "lab-demo-token";
const pollIntervalMs = Math.max(1000, Number(process.env.POLL_INTERVAL_MS || 3000));
const publicDir = path.join(__dirname, "public");
const userSessions = new Map();

const workerState = {
  pollIntervalMs,
  running: false,
  lastRunAt: null,
  lastProcessedCount: 0,
  lastChangedCount: 0,
  lastError: null
};

async function repairStoreState() {
  return withStoreLock(async () => {
    const store = loadStore();
    const repairedCards = repairCards(store.cards);

    if (repairedCards > 0) {
      saveStore(store);
    }

    return { repairedCards };
  });
}

function getAdminTokenFromRequest(req, url) {
  const headerToken = req.headers["x-admin-token"];
  const queryToken = url.searchParams.get("adminToken");
  return String(headerToken || queryToken || "").trim();
}

function requireAdmin(req, res, url) {
  const suppliedToken = getAdminTokenFromRequest(req, url);
  if (!suppliedToken || suppliedToken !== adminToken) {
    sendJson(res, 401, { error: "admin token is invalid" });
    return false;
  }
  return true;
}

function nowIso() {
  return new Date().toISOString();
}

function createUserSession(card) {
  const token = crypto.randomBytes(24).toString("hex");
  userSessions.set(token, {
    cardId: card.id,
    orderId: card.usedByOrderId || null,
    createdAt: nowIso()
  });

  if (userSessions.size > 500) {
    const firstKey = userSessions.keys().next().value;
    if (firstKey) {
      userSessions.delete(firstKey);
    }
  }

  return token;
}

function getUserToken(req, url) {
  const headerToken = req.headers["x-access-token"];
  const queryToken = url.searchParams.get("accessToken");
  return String(headerToken || queryToken || "").trim();
}

function getUserSession(req, url) {
  const token = getUserToken(req, url);
  if (!token) {
    return null;
  }

  return {
    token,
    data: userSessions.get(token) || null
  };
}

function requireUserSession(req, res, url) {
  const session = getUserSession(req, url);
  if (!session?.data) {
    sendJson(res, 401, { error: "access token is invalid" });
    return null;
  }

  return session;
}

function getSessionCard(store, session) {
  return findCardById(store, session?.data?.cardId);
}

function getSessionOrderId(store, session) {
  const card = getSessionCard(store, session);
  return session?.data?.orderId || card?.usedByOrderId || null;
}

function getSessionOrder(store, session) {
  const orderId = getSessionOrderId(store, session);
  return orderId ? store.orders.find((item) => item.id === orderId) : null;
}

function getOrderRetryGate(order) {
  if (!order) {
    return {
      canCreateAnotherOrder: true,
      reason: "card_unused",
      retryAvailableAt: null
    };
  }

  const orderView = buildOrderPublicView(order);

  if (order.status === "fulfilled" || order.resultPayload?.verificationCode) {
    return {
      canCreateAnotherOrder: false,
      reason: "verification_received",
      retryAvailableAt: null
    };
  }

  if (orderView.retryState?.canRetry) {
    return {
      canCreateAnotherOrder: true,
      reason: "retry_available",
      retryAvailableAt: orderView.retryState.retryAvailableAt
    };
  }

  return {
    canCreateAnotherOrder: false,
    reason: "waiting_retry_window",
    retryAvailableAt: orderView.retryState?.retryAvailableAt || null
  };
}

async function runSyncTick(forceAll = false) {
  if (workerState.running) {
    return;
  }

  workerState.running = true;

  try {
    const result = await withStoreLock(async () => {
      const store = loadStore();
      const syncResult = await syncActiveOrders(store, { forceAll });

      if (syncResult.changed) {
        saveStore(store);
      }

      return syncResult;
    });

    workerState.lastRunAt = new Date().toISOString();
    workerState.lastProcessedCount = result.processedCount;
    workerState.lastChangedCount = result.changedCount;
    workerState.lastError = null;
  } catch (error) {
    workerState.lastRunAt = new Date().toISOString();
    workerState.lastError = error.message;
  } finally {
    workerState.running = false;
  }
}

async function handleApi(req, res, url) {
  const pathname = url.pathname;

  if (req.method === "POST" && pathname === "/api/session/open") {
    try {
      const body = await parseJsonBody(req);
      const accessCode = String(body.accessCode || "").trim();
      const store = loadStore();
      const card = findCardByCode(store, accessCode);

      if (!card) {
        sendJson(res, 401, { error: "access code is invalid" });
        return;
      }

      if (card.status === "allocating") {
        sendJson(res, 409, { error: "card is currently being used" });
        return;
      }

      if (card.status === "used" && !card.usedByOrderId) {
        sendJson(res, 401, { error: "access code is invalid" });
        return;
      }

      const token = createUserSession(card);
      sendJson(res, 200, {
        token,
        cardStatus: card.status,
        orderId: card.usedByOrderId || null
      });
    } catch (error) {
      sendJson(res, 400, { error: error.message });
    }
    return;
  }

  if (req.method === "GET" && pathname === "/api/catalog") {
    const session = requireUserSession(req, res, url);
    if (!session) {
      return;
    }
    const store = loadStore();
    sendJson(res, 200, buildCatalog(store));
    return;
  }

  if (req.method === "GET" && pathname === "/api/stats") {
    const session = requireUserSession(req, res, url);
    if (!session) {
      return;
    }
    const store = loadStore();
    const orderId = getSessionOrderId(store, session);
    const order = orderId ? store.orders.find((item) => item.id === orderId) : null;
    sendJson(res, 200, {
      hasOrder: Boolean(order),
      orderStatus: order?.status || null
    });
    return;
  }

  if (req.method === "GET" && pathname === "/api/orders") {
    const session = requireUserSession(req, res, url);
    if (!session) {
      return;
    }
    const store = loadStore();
    const orderId = getSessionOrderId(store, session);
    const orders = orderId
      ? store.orders.filter((item) => item.id === orderId).map(buildOrderPublicView)
      : [];
    sendJson(res, 200, { orders });
    return;
  }

  if (req.method === "POST" && pathname === "/api/orders") {
    const session = requireUserSession(req, res, url);
    if (!session) {
      return;
    }
    try {
      const body = await parseJsonBody(req);
      const responsePayload = await withStoreLock(async () => {
        const store = loadStore();
        const card = getSessionCard(store, session);

        if (!card) {
          return {
            statusCode: 401,
            body: { error: "access token is invalid" }
          };
        }

        const latestOrder = getSessionOrder(store, session);
        const retryGate = getOrderRetryGate(latestOrder);

        if (!retryGate.canCreateAnotherOrder) {
          const retryTimeHint = retryGate.retryAvailableAt
            ? `retry available at ${retryGate.retryAvailableAt}`
            : "this card has already completed";
          return {
            statusCode: 409,
            body: { error: retryTimeHint, retryAvailableAt: retryGate.retryAvailableAt }
          };
        }

        if (latestOrder) {
          await releaseOrderForRetry(store, latestOrder);
        }

        if (!reserveCard(card, { allowUsed: card.status === "used" })) {
          return {
            statusCode: 409,
            body: { error: "card is currently being used" }
          };
        }

        saveStore(store);

        try {
          const result = await createOrder(store, body);

          if (result.error) {
            releaseCard(card, result.error);
            saveStore(store);
            return {
              statusCode: result.statusCode || 400,
              body: { error: result.error }
            };
          }

          result.order.accessCardId = card.id;
          result.order.accessCardCode = card.code;
          markCardUsed(card, result.order);
          session.data.orderId = result.order.id;
          saveStore(store);

          return {
            statusCode: 201,
            body: buildOrderPublicView(result.order)
          };
        } catch (error) {
          if (card.status === "allocating") {
            releaseCard(card, error.message);
            saveStore(store);
          }

          return {
            statusCode: 400,
            body: { error: error.message }
          };
        }
      });

      sendJson(res, responsePayload.statusCode, responsePayload.body);
    } catch (error) {
      sendJson(res, 400, { error: error.message });
    }
    return;
  }

  if (req.method === "GET" && pathname.startsWith("/api/orders/")) {
    const session = requireUserSession(req, res, url);
    if (!session) {
      return;
    }
    const orderId = pathname.split("/").pop();
    const store = loadStore();
    const allowedOrderId = getSessionOrderId(store, session);
    const order = allowedOrderId === orderId ? store.orders.find((item) => item.id === orderId) : null;

    if (!order) {
      sendJson(res, 404, { error: "order not found" });
      return;
    }

    sendJson(res, 200, buildOrderPublicView(order));
    return;
  }

  if (req.method === "POST" && pathname.startsWith("/api/orders/") && pathname.endsWith("/cancel")) {
    const session = requireUserSession(req, res, url);
    if (!session) {
      return;
    }
    const orderId = pathname.split("/")[3];
    const store = loadStore();
    const allowedOrderId = getSessionOrderId(store, session);

    if (!allowedOrderId || allowedOrderId !== orderId) {
      sendJson(res, 404, { error: "order not found" });
      return;
    }

    const responsePayload = await withStoreLock(async () => {
      const lockedStore = loadStore();
      const result = await cancelOrder(lockedStore, orderId);

      if (result.error) {
        return {
          statusCode: result.statusCode || (result.error === "order not found" ? 404 : 400),
          body: { error: result.error }
        };
      }

      saveStore(lockedStore);
      return {
        statusCode: 200,
        body: buildOrderPublicView(result.order)
      };
    });

    sendJson(res, responsePayload.statusCode, responsePayload.body);
    return;
  }

  if (req.method === "GET" && pathname === "/api/admin/config") {
    if (!requireAdmin(req, res, url)) {
      return;
    }

    const store = loadStore();
    sendJson(res, 200, {
      products: store.products,
      countries: store.countries,
      priceRules: store.priceRules,
      cards: listCards(store),
      cardStats: buildCardStats(store.cards),
      stats: buildStats(store),
      recentOrders: store.orders.slice(0, 60).map(buildOrderPublicView),
      syncLogs: getRecentSyncLogs(store),
      workerState,
      providerInfo: grizzlyProvider.getPublicConfig(),
      providerMode: process.env.PROVIDER_MODE || "mock"
    });
    return;
  }

  if (req.method === "POST" && pathname === "/api/admin/cards") {
    if (!requireAdmin(req, res, url)) {
      return;
    }

    try {
      const body = await parseJsonBody(req);
      const responsePayload = await withStoreLock(async () => {
        const store = loadStore();
        const card = addCard(store, body.code);
        saveStore(store);
        return {
          card,
          cards: listCards(store),
          cardStats: buildCardStats(store.cards),
          createdCodes: [card.code]
        };
      });
      sendJson(res, 201, responsePayload);
    } catch (error) {
      sendJson(res, 400, { error: error.message });
    }
    return;
  }

  if (req.method === "POST" && pathname === "/api/admin/cards/generate") {
    if (!requireAdmin(req, res, url)) {
      return;
    }

    try {
      const body = await parseJsonBody(req);
      const responsePayload = await withStoreLock(async () => {
        const store = loadStore();
        const created = generateCards(store, {
          count: body.count,
          prefix: body.prefix,
          codeLength: body.codeLength
        });
        saveStore(store);
        return {
          createdCodes: created.map((card) => card.code),
          cards: listCards(store),
          cardStats: buildCardStats(store.cards)
        };
      });
      sendJson(res, 201, responsePayload);
    } catch (error) {
      sendJson(res, 400, { error: error.message });
    }
    return;
  }

  if (req.method === "GET" && pathname === "/api/admin/cards/lookup") {
    if (!requireAdmin(req, res, url)) {
      return;
    }

    const code = String(url.searchParams.get("code") || "").trim();
    const store = loadStore();
    const card = findCardByCode(store, code);

    if (!card) {
      sendJson(res, 404, { error: "card not found" });
      return;
    }

    const order = card.usedByOrderId ? store.orders.find((item) => item.id === card.usedByOrderId) : null;
    const syncLogs = order
      ? store.syncLogs.filter((item) => item.orderId === order.id).slice(0, 10)
      : [];

    sendJson(res, 200, {
      card,
      order: order ? buildOrderPublicView(order) : null,
      syncLogs
    });
    return;
  }

  if (req.method === "DELETE" && pathname === "/api/admin/cards") {
    if (!requireAdmin(req, res, url)) {
      return;
    }

    try {
      const body = await parseJsonBody(req);
      const responsePayload = await withStoreLock(async () => {
        const store = loadStore();
        const removed = removeCard(store, body.code);
        saveStore(store);
        return {
          removed,
          cards: listCards(store),
          cardStats: buildCardStats(store.cards)
        };
      });
      sendJson(res, 200, responsePayload);
    } catch (error) {
      sendJson(res, 400, { error: error.message });
    }
    return;
  }

  if (req.method === "GET" && pathname === "/api/admin/provider/meta") {
    if (!requireAdmin(req, res, url)) {
      return;
    }

    sendJson(res, 200, {
      providerInfo: grizzlyProvider.getPublicConfig(),
      providerMode: process.env.PROVIDER_MODE || "mock"
    });
    return;
  }

  if (req.method === "GET" && pathname === "/api/admin/provider/balance") {
    if (!requireAdmin(req, res, url)) {
      return;
    }

    try {
      const data = await grizzlyProvider.getBalance();
      sendJson(res, 200, data);
    } catch (error) {
      sendJson(res, error.statusCode || 502, { error: error.message });
    }
    return;
  }

  if (req.method === "GET" && pathname === "/api/admin/provider/services") {
    if (!requireAdmin(req, res, url)) {
      return;
    }

    try {
      const data = await grizzlyProvider.getServicesList();
      sendJson(res, 200, data);
    } catch (error) {
      sendJson(res, error.statusCode || 502, { error: error.message });
    }
    return;
  }

  if (req.method === "GET" && pathname === "/api/admin/provider/active-activations") {
    if (!requireAdmin(req, res, url)) {
      return;
    }

    try {
      const data = await grizzlyProvider.getActiveActivations();
      sendJson(res, 200, data);
    } catch (error) {
      sendJson(res, error.statusCode || 502, { error: error.message });
    }
    return;
  }

  if (req.method === "GET" && pathname === "/api/admin/provider/countries") {
    if (!requireAdmin(req, res, url)) {
      return;
    }

    try {
      const data = await grizzlyProvider.getCountries();
      sendJson(res, 200, data);
    } catch (error) {
      sendJson(res, error.statusCode || 502, { error: error.message });
    }
    return;
  }

  if (req.method === "GET" && pathname === "/api/admin/provider/country-prices") {
    if (!requireAdmin(req, res, url)) {
      return;
    }

    try {
      const store = loadStore();
      const data = await grizzlyProvider.getCountryPriceSummaries(store.countries);
      sendJson(res, 200, data);
    } catch (error) {
      sendJson(res, error.statusCode || 502, { error: error.message });
    }
    return;
  }

  if (req.method === "GET" && pathname === "/api/admin/provider/prices") {
    if (!requireAdmin(req, res, url)) {
      return;
    }

    const version = String(url.searchParams.get("version") || "v3").trim().toLowerCase();
    const service = String(url.searchParams.get("service") || "").trim();
    const country = String(url.searchParams.get("country") || "").trim();

    try {
      const data = await grizzlyProvider.getPrices({ version, service, country });
      sendJson(res, 200, data);
    } catch (error) {
      sendJson(res, error.statusCode || 502, { error: error.message });
    }
    return;
  }

  if (req.method === "GET" && pathname === "/api/admin/provider/activation-status") {
    if (!requireAdmin(req, res, url)) {
      return;
    }

    const id = String(url.searchParams.get("id") || "").trim();
    const version = String(url.searchParams.get("version") || "legacy").trim().toLowerCase();

    try {
      const data =
        version === "v2" ? await grizzlyProvider.getActivationStatusV2(id) : await grizzlyProvider.getActivationStatus(id);
      sendJson(res, 200, { id, version, data });
    } catch (error) {
      sendJson(res, error.statusCode || 502, { error: error.message });
    }
    return;
  }

  if (req.method === "POST" && pathname === "/api/admin/provider/activation-status") {
    if (!requireAdmin(req, res, url)) {
      return;
    }

    try {
      const body = await parseJsonBody(req);
      const id = String(body.id || "").trim();
      const status = String(body.status || "").trim();
      const forward = body.forward === undefined ? undefined : String(body.forward).trim();
      const data = await grizzlyProvider.setActivationStatus({ id, status, forward });
      sendJson(res, 200, { id, status, data });
    } catch (error) {
      sendJson(res, error.statusCode || 502, { error: error.message });
    }
    return;
  }

  if (req.method === "POST" && pathname === "/api/admin/sync-now") {
    if (!requireAdmin(req, res, url)) {
      return;
    }

    await runSyncTick(true);
    const store = loadStore();
    sendJson(res, 200, {
      ok: true,
      stats: buildStats(store),
      syncLogs: getRecentSyncLogs(store),
      workerState
    });
    return;
  }

  if (req.method === "PUT" && pathname.startsWith("/api/admin/countries/")) {
    if (!requireAdmin(req, res, url)) {
      return;
    }

    const code = pathname.split("/").pop().toUpperCase();
    const store = loadStore();
    const current = store.countries.find((item) => item.code === code);

    if (!current) {
      sendJson(res, 404, { error: "country not found" });
      return;
    }

    try {
      const body = await parseJsonBody(req);
      const responsePayload = await withStoreLock(async () => {
        const lockedStore = loadStore();
        const lockedCurrent = lockedStore.countries.find((item) => item.code === code);

        if (!lockedCurrent) {
          return { notFound: true };
        }

        const nextCountry = sanitizeCountryUpdate(body, lockedCurrent);
        lockedStore.countries = lockedStore.countries.map((item) => (item.code === code ? nextCountry : item));
        saveStore(lockedStore);
        return { nextCountry };
      });

      if (responsePayload.notFound) {
        sendJson(res, 404, { error: "country not found" });
        return;
      }

      sendJson(res, 200, responsePayload.nextCountry);
    } catch (error) {
      sendJson(res, 400, { error: error.message });
    }
    return;
  }

  if (req.method === "POST" && pathname === "/api/admin/countries") {
    if (!requireAdmin(req, res, url)) {
      return;
    }

    try {
      const body = await parseJsonBody(req);
      const nextCountry = await withStoreLock(async () => {
        const store = loadStore();
        const createdCountry = sanitizeCountryCreate(body, store.countries);
        store.countries.push(createdCountry);
        saveStore(store);
        return createdCountry;
      });
      sendJson(res, 201, nextCountry);
    } catch (error) {
      sendJson(res, 400, { error: error.message });
    }
    return;
  }

  if (req.method === "PUT" && pathname.startsWith("/api/admin/pricing/")) {
    if (!requireAdmin(req, res, url)) {
      return;
    }

    const segments = pathname.split("/");
    const countryCode = String(segments[4] || "").toUpperCase();
    const productCode = String(segments[5] || "").trim();

    if (!countryCode || !productCode) {
      sendJson(res, 400, { error: "countryCode and productCode are required" });
      return;
    }

    try {
      const body = await parseJsonBody(req);
      const store = loadStore();
      const existing = store.priceRules.find(
        (item) => item.countryCode === countryCode && item.productCode === productCode
      );
      const nextRule = sanitizeRuleUpdate(body, existing, countryCode, productCode);
      const nextRules = store.priceRules.filter(
        (item) => !(item.countryCode === countryCode && item.productCode === productCode)
      );
      nextRules.push(nextRule);
      store.priceRules = nextRules;
      saveStore(store);
      sendJson(res, 200, nextRule);
    } catch (error) {
      sendJson(res, 400, { error: error.message });
    }
    return;
  }

  if (req.method === "POST" && pathname === "/api/admin/reset-demo") {
    if (!requireAdmin(req, res, url)) {
      return;
    }

    const store = await withStoreLock(async () => resetStore());
    sendJson(res, 200, {
      ok: true,
      stats: buildStats(store),
      syncLogs: getRecentSyncLogs(store),
      workerState
    });
    return;
  }

  sendJson(res, 404, { error: "not found" });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);

  try {
    if (url.pathname.startsWith("/api/")) {
      await handleApi(req, res, url);
      return;
    }

    serveStatic(publicDir, res, url.pathname);
  } catch (error) {
    sendJson(res, 500, { error: "internal server error" });
  }
});

(async () => {
  try {
    const repairResult = await repairStoreState();
    if (repairResult.repairedCards > 0) {
      console.log(`Recovered ${repairResult.repairedCards} stale card records.`);
    }
  } catch (error) {
    console.error(`Store repair failed: ${error.message}`);
  }

  server.listen(port, host, () => {
    console.log(`Provider Order Lab running on http://${host}:${port}`);
    console.log(`Admin token: ${process.env.ADMIN_TOKEN ? "configured" : "using default demo token"}`);
    console.log(`Poll interval: ${pollIntervalMs}ms`);
  });

  setInterval(() => {
    runSyncTick(false);
  }, pollIntervalMs);

  runSyncTick(true);
})();
