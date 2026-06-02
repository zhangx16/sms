const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const { getConfiguredProvider, getProviderForOrder } = require("./provider-router");

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8"
};

const retryWaitMs = Math.max(60_000, Number(process.env.ORDER_RETRY_WAIT_MS || 5 * 60 * 1000));
const releaseRetryIntervalMs = Math.max(15_000, Number(process.env.ORDER_RELEASE_RETRY_MS || 30_000));

function nowIso() {
  return new Date().toISOString();
}

function normalizeCurrency(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) {
    return 0;
  }
  return Number(number.toFixed(3));
}

function normalizeRate(value, fallback = 0) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) {
    return fallback;
  }
  return Number(number.toFixed(3));
}

function parseJsonBody(req) {
  return new Promise((resolve, reject) => {
    let buffer = "";

    req.on("data", (chunk) => {
      buffer += chunk.toString();
      if (buffer.length > 1_000_000) {
        reject(new Error("Body too large"));
        req.destroy();
      }
    });

    req.on("end", () => {
      if (!buffer) {
        resolve({});
        return;
      }

      try {
        resolve(JSON.parse(buffer));
      } catch (error) {
        reject(new Error("Invalid JSON"));
      }
    });

    req.on("error", reject);
  });
}

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  });
  res.end(JSON.stringify(payload));
}

function sendText(res, statusCode, payload) {
  res.writeHead(statusCode, {
    "Content-Type": "text/plain; charset=utf-8",
    "Cache-Control": "no-store"
  });
  res.end(payload);
}

function serveStatic(publicDir, res, pathname) {
  const requestPath = pathname === "/" ? "/index.html" : pathname === "/admin" ? "/admin.html" : pathname;
  const filePath = path.normalize(path.join(publicDir, requestPath));

  if (!filePath.startsWith(publicDir)) {
    sendText(res, 403, "Forbidden");
    return;
  }

  fs.readFile(filePath, (error, data) => {
    if (error) {
      if (error.code === "ENOENT") {
        sendText(res, 404, "Not found");
        return;
      }

      sendText(res, 500, "Server error");
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      "Content-Type": mimeTypes[ext] || "application/octet-stream",
      "Cache-Control": "no-store"
    });
    res.end(data);
  });
}

function makeRuleKey(countryCode, productCode) {
  return `${String(countryCode || "").toUpperCase()}::${String(productCode || "").trim()}`;
}

function computeSellPrice(upstreamCost, rule = {}) {
  const safeCost = normalizeCurrency(upstreamCost);
  const mode = String(rule.pricingMode || "fixed");
  const fixedPrice = normalizeCurrency(rule.fixedPrice);
  const markupAmount = normalizeCurrency(rule.markupAmount);
  const markupRate = normalizeRate(rule.markupRate, 1);
  const minPrice = normalizeCurrency(rule.minPrice);
  const fallback = safeCost;

  let candidate = fallback;
  if (mode === "fixed") {
    candidate = fixedPrice || fallback;
  } else if (mode === "cost_plus") {
    candidate = safeCost + markupAmount;
  } else if (mode === "rate") {
    candidate = safeCost * (markupRate || 1);
  }

  return Number(Math.max(candidate, minPrice).toFixed(3));
}

function buildCatalog(store) {
  const product = store.products.find((item) => item.enabled) || store.products[0];
  const ruleMap = new Map(store.priceRules.map((rule) => [makeRuleKey(rule.countryCode, rule.productCode), rule]));

  const countries = store.countries
    .map((country) => {
      const rule = ruleMap.get(makeRuleKey(country.code, product.code));
      const upstreamCost = normalizeCurrency(country.mockUpstreamCost);
      const configuredSellPrice = normalizeCurrency(country.sellPrice);
      const sellPrice = configuredSellPrice || computeSellPrice(upstreamCost, rule);
      return {
        code: country.code,
        name: country.name,
        enabled: Boolean(country.enabled && product.enabled),
        upstreamCost,
        sellPrice,
        leadTimeSec: Math.max(3, Number(country.leadTimeSec) || 12),
        failureRate: normalizeRate(country.failureRate),
        pricingMode: configuredSellPrice ? "country_fixed" : rule?.pricingMode || "fixed"
      };
    })
    .sort((left, right) => left.sellPrice - right.sellPrice);

  return {
    product,
    countries
  };
}

function isTerminalOrder(order) {
  if (!order) {
    return true;
  }

  if (order.status === "fulfilled" || order.status === "cancelled") {
    return true;
  }

  if (order.status === "timeout_refunded") {
    const releasePending =
      order?.supplier?.releaseRequestedAt &&
      !order?.supplier?.cancelledAt &&
      !order.resultPayload?.verificationCode;
    return !releasePending;
  }

  return false;
}

function appendTimeline(order, status, note) {
  const lastEntry = order.timeline[order.timeline.length - 1];
  if (lastEntry?.status === status && lastEntry?.note === note) {
    return;
  }

  order.timeline.push({
    status,
    note,
    at: nowIso()
  });
}

function pushSyncLog(store, entry) {
  const nextEntry = {
    id: crypto.randomUUID(),
    at: nowIso(),
    ...entry
  };

  store.syncLogs.unshift(nextEntry);
  store.syncLogs = store.syncLogs.slice(0, 200);
}

function buildOrderPublicView(order) {
  const retryReferenceTime = order.supplier?.createdAt || order.createdAt;
  const retryAvailableAt = retryReferenceTime ? new Date(new Date(retryReferenceTime).getTime() + retryWaitMs) : null;
  const retryAvailableAtIso = retryAvailableAt ? retryAvailableAt.toISOString() : null;
  const retryEligibleStatuses = new Set([
    "created",
    "submitted",
    "waiting_result",
    "timeout_refunded",
    "cancelled",
    "sync_failed"
  ]);
  const hasVerificationCode = Boolean(order.resultPayload?.verificationCode);
  const canRetry =
    retryEligibleStatuses.has(order.status) &&
    !hasVerificationCode &&
    retryAvailableAt &&
    Date.now() >= retryAvailableAt.getTime();

  return {
    id: order.id,
    productCode: order.productCode,
    countryCode: order.countryCode,
    accessCardCode: order.accessCardCode || null,
    accessCardId: order.accessCardId || null,
    status: order.status,
    sellPrice: order.sellPrice,
    upstreamCost: order.upstreamCost,
    margin: order.margin,
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
    supplierReference: order.supplier?.upstreamOrderId || null,
    supplierState: order.supplier
        ? {
          providerName: order.supplier.providerName,
          assignedNumber: order.supplier.assignedNumber,
          remoteStatus: order.supplier.remoteStatus,
          selectedPrice: order.supplier.selectedPrice ?? null,
          maxPrice: order.supplier.maxPrice ?? null,
          providerIds: order.supplier.providerIds ?? null,
          priceCeiling: order.supplier.priceCeiling ?? null,
          pollCount: order.supplier.pollCount,
          lastPolledAt: order.supplier.lastPolledAt,
          nextPollAt: order.supplier.nextPollAt,
          expiresAt: order.supplier.expiresAt || null,
          releaseRequestedAt: order.supplier.releaseRequestedAt || null
        }
      : null,
    resultPayload: order.status === "fulfilled" ? order.resultPayload : null,
    refundAmount: order.refundAmount || 0,
    failureReason: order.failureReason || null,
    retryState: {
      waitMs: retryWaitMs,
      retryAvailableAt: retryAvailableAtIso,
      canRetry: Boolean(canRetry),
      countdownSec:
        retryAvailableAt && Date.now() < retryAvailableAt.getTime()
          ? Math.max(0, Math.ceil((retryAvailableAt.getTime() - Date.now()) / 1000))
          : 0
    },
    timeline: Array.isArray(order.timeline) ? order.timeline : []
  };
}

function applyProviderSnapshot(store, order, snapshot, source) {
  const previousStatus = order.status;
  const previousRemoteStatus = order.supplier.remoteStatus;
  const now = nowIso();

  order.updatedAt = now;
  order.supplier.remoteStatus = snapshot.remoteStatus;
  order.supplier.lastPolledAt = now;
  order.supplier.pollCount = Number(order.supplier.pollCount || 0) + 1;
  order.supplier.nextPollAt = snapshot.nextPollAt || null;

  if (snapshot.remoteStatus === "queued") {
    order.status = order.status === "created" ? "submitted" : order.status;
  }

  if (snapshot.remoteStatus === "accepted") {
    order.status = "waiting_result";
    if (previousRemoteStatus !== "accepted") {
      appendTimeline(order, "waiting_result", "Provider accepted the order. Polling for a result.");
    }
  }

  if (snapshot.remoteStatus === "completed") {
    order.status = "fulfilled";
    order.resultPayload = snapshot.resultPayload || null;
    appendTimeline(order, "fulfilled", "Result payload synced from provider.");
  }

  if (snapshot.remoteStatus === "timed_out") {
    order.status = "timeout_refunded";
    order.refundAmount = order.sellPrice;
    order.failureReason = "Provider timed out. The storefront marked the order for refund.";
    appendTimeline(order, "timeout_refunded", "Provider timeout synced and refund applied.");
  }

  if (snapshot.remoteStatus === "cancelled") {
    order.status = "cancelled";
    order.refundAmount = order.sellPrice;
    appendTimeline(order, "cancelled", "Cancellation synced to the provider.");
  }

  pushSyncLog(store, {
    orderId: order.id,
    direction: source,
    event: "poll_status",
    remoteStatus: snapshot.remoteStatus,
    localStatus: order.status,
    message: snapshot.message
  });

  return previousStatus !== order.status || previousRemoteStatus !== order.supplier.remoteStatus;
}

async function createOrder(store, payload) {
  const catalog = buildCatalog(store);
  const selectedCountryCode = String(payload.countryCode || "").toUpperCase();
  const country = catalog.countries.find((item) => item.code === selectedCountryCode);
  const countryConfig = store.countries.find((item) => item.code === selectedCountryCode);

  if (!country || !country.enabled) {
    return { error: "country is unavailable" };
  }

  if (!countryConfig) {
    return { error: "country configuration is missing", statusCode: 500 };
  }

  const id = crypto.randomUUID();
  const createdAt = nowIso();
  const order = {
    id,
    productCode: catalog.product.code,
    countryCode: country.code,
    status: "created",
    sellPrice: normalizeCurrency(country.sellPrice),
    upstreamCost: normalizeCurrency(country.upstreamCost),
    margin: normalizeCurrency(country.sellPrice - country.upstreamCost),
    createdAt,
    updatedAt: createdAt,
    supplier: null,
    resultPayload: null,
    refundAmount: 0,
    failureReason: null,
    syncErrorCount: 0,
    timeline: [
      { status: "created", note: "Order accepted by the storefront.", at: createdAt }
    ]
  };

  let providerResult;
  try {
    providerResult = await getConfiguredProvider().createOrder({
      countryCode: country.code,
      country: countryConfig,
      leadTimeSec: country.leadTimeSec,
      failureRate: country.failureRate
    });
  } catch (error) {
    return {
      error: error.message || "provider create order failed",
      statusCode: Number(error.statusCode || 502)
    };
  }

  order.status = "submitted";
  order.supplier = providerResult.supplierOrder;
  order.resultPayload = null;
  order.updatedAt = nowIso();
  appendTimeline(order, "submitted", "Order submitted to the provider adapter.");

  pushSyncLog(store, {
    orderId: order.id,
    direction: "outbound",
    event: "create_order",
    remoteStatus: providerResult.snapshot.remoteStatus,
    localStatus: order.status,
    message: `Created provider order ${providerResult.supplierOrder.upstreamOrderId}.`
  });

  applyProviderSnapshot(store, order, providerResult.snapshot, "inbound");
  store.orders.unshift(order);
  return { order };
}

async function syncSingleOrder(store, order) {
  const provider = getProviderForOrder(order);

  if (
    order?.supplier?.releaseRequestedAt &&
    !order.supplier.cancelledAt &&
    !order.resultPayload?.verificationCode &&
    !["fulfilled", "cancelled"].includes(order.status)
  ) {
    try {
      const snapshot = await provider.cancelOrder(order.supplier);
      order.syncErrorCount = 0;
      return applyProviderSnapshot(store, order, snapshot, "inbound");
    } catch (error) {
      const now = Date.now();
      const expiresAt = order.supplier.expiresAt ? new Date(order.supplier.expiresAt).getTime() : 0;
      const retryAt =
        expiresAt && now < expiresAt
          ? new Date(Math.min(expiresAt, now + releaseRetryIntervalMs)).toISOString()
          : new Date(now + releaseRetryIntervalMs).toISOString();

      order.supplier.nextPollAt = retryAt;
      order.updatedAt = nowIso();
      pushSyncLog(store, {
        orderId: order.id,
        direction: "system",
        event: "release_retry",
        remoteStatus: order.supplier?.remoteStatus || "unknown",
        localStatus: order.status,
        message: `Release retry pending: ${error.message}`
      });
      return true;
    }
  }

  try {
    const snapshot = await provider.pollOrder(order.supplier);
    order.syncErrorCount = 0;
    if (order.status === "sync_failed") {
      order.failureReason = null;
    }
    return applyProviderSnapshot(store, order, snapshot, "inbound");
  } catch (error) {
    const now = Date.now();
    const expiresAt = order.supplier.expiresAt ? new Date(order.supplier.expiresAt).getTime() : 0;
    const retryAt =
      expiresAt && now < expiresAt
        ? new Date(Math.min(expiresAt, now + releaseRetryIntervalMs)).toISOString()
        : new Date(now + releaseRetryIntervalMs).toISOString();

    order.syncErrorCount = Number(order.syncErrorCount || 0) + 1;
    order.updatedAt = nowIso();
    order.supplier.nextPollAt = retryAt;
    pushSyncLog(store, {
      orderId: order.id,
      direction: "system",
      event: "sync_error",
      remoteStatus: order.supplier?.remoteStatus || "unknown",
      localStatus: order.status,
      message: error.message
    });

    if (expiresAt && now >= expiresAt) {
      order.status = "timeout_refunded";
      order.refundAmount = order.sellPrice;
      order.failureReason =
        "Local timeout reached while provider sync was failing. Refund applied and provider release will keep retrying.";
      order.supplier.releaseRequestedAt = order.supplier.releaseRequestedAt || nowIso();
      appendTimeline(
        order,
        "timeout_refunded",
        "Local timeout reached during provider sync failure. Refund applied and release will keep retrying."
      );
      pushSyncLog(store, {
        orderId: order.id,
        direction: "system",
        event: "timeout_release_retry",
        remoteStatus: order.supplier?.remoteStatus || "unknown",
        localStatus: order.status,
        message: "Local timeout reached while sync was failing. Provider release has been scheduled for retry."
      });
      return true;
    }

    if (order.syncErrorCount >= 3) {
      order.failureReason = `Provider sync has failed ${order.syncErrorCount} times in a row. The system will keep retrying automatically.`;
    }

    return true;
  }
}

async function syncActiveOrders(store, options = {}) {
  const forceAll = Boolean(options.forceAll);
  const now = Date.now();
  let changedCount = 0;
  let processedCount = 0;

  for (const order of store.orders) {
    if (!order?.supplier || isTerminalOrder(order)) {
      continue;
    }

    const nextPollAt = order.supplier.nextPollAt ? new Date(order.supplier.nextPollAt).getTime() : 0;
    if (!forceAll && nextPollAt > now) {
      continue;
    }

    processedCount += 1;
    if (await syncSingleOrder(store, order)) {
      changedCount += 1;
    }
  }

  return {
    changed: changedCount > 0,
    changedCount,
    processedCount
  };
}

async function cancelOrder(store, orderId) {
  const order = store.orders.find((item) => item.id === orderId);

  if (!order) {
    return { error: "order not found", statusCode: 404 };
  }

  if (isTerminalOrder(order)) {
    return { error: "order cannot be cancelled anymore" };
  }

  let snapshot;
  try {
    snapshot = await getProviderForOrder(order).cancelOrder(order.supplier);
  } catch (error) {
    return {
      error: error.message || "provider cancel order failed",
      statusCode: Number(error.statusCode || 502)
    };
  }

  applyProviderSnapshot(store, order, snapshot, "inbound");
  pushSyncLog(store, {
    orderId: order.id,
    direction: "outbound",
    event: "cancel_order",
    remoteStatus: snapshot.remoteStatus,
    localStatus: order.status,
    message: "Cancellation request sent to provider."
  });

  return { order };
}

async function releaseOrderForRetry(store, order) {
  if (!order?.supplier) {
    return false;
  }

  if (isTerminalOrder(order) || order.resultPayload?.verificationCode) {
    return false;
  }

  order.supplier.releaseRequestedAt = nowIso();
  order.updatedAt = nowIso();

  const result = await cancelOrder(store, order.id);
  if (!result.error) {
    pushSyncLog(store, {
      orderId: order.id,
      direction: "system",
      event: "release_now",
      remoteStatus: order.supplier.remoteStatus,
      localStatus: order.status,
      message: "Retry requested. The previous number is being released immediately."
    });
    return true;
  }

  const now = Date.now();
  const expiresAt = order.supplier.expiresAt ? new Date(order.supplier.expiresAt).getTime() : 0;
  order.supplier.nextPollAt =
    expiresAt && now < expiresAt
      ? new Date(Math.min(expiresAt, now + releaseRetryIntervalMs)).toISOString()
      : new Date(now + releaseRetryIntervalMs).toISOString();
  pushSyncLog(store, {
    orderId: order.id,
    direction: "system",
    event: "schedule_release",
    remoteStatus: order.supplier.remoteStatus,
    localStatus: order.status,
    message: `Retry requested. The previous number will keep retrying release: ${result.error}`
  });
  return true;
}

function buildStats(store) {
  const orders = store.orders;
  const totalRevenue = orders
    .filter((order) => order.status === "fulfilled")
    .reduce((sum, order) => sum + order.sellPrice, 0);
  const totalCost = orders
    .filter((order) => order.status === "fulfilled")
    .reduce((sum, order) => sum + order.upstreamCost, 0);
  const refundAmount = orders.reduce((sum, order) => sum + (order.refundAmount || 0), 0);
  const fulfilledCount = orders.filter((order) => order.status === "fulfilled").length;
  const refundedCount = orders.filter((order) => order.status === "timeout_refunded").length;
  const activeCount = orders.filter((order) => ["created", "submitted", "waiting_result"].includes(order.status)).length;

  return {
    orderCount: orders.length,
    fulfilledCount,
    refundedCount,
    activeCount,
    totalRevenue: Number(totalRevenue.toFixed(3)),
    totalCost: Number(totalCost.toFixed(3)),
    grossMargin: Number((totalRevenue - totalCost).toFixed(3)),
    refundAmount: Number(refundAmount.toFixed(3))
  };
}

function sanitizeCountryUpdate(body, current) {
  return {
    ...current,
    code: String(body.code ?? current.code).trim().toUpperCase(),
    name: String(body.name ?? current.name).trim() || current.name,
    enabled: body.enabled === undefined ? current.enabled : Boolean(body.enabled),
    mockUpstreamCost: normalizeCurrency(body.mockUpstreamCost ?? current.mockUpstreamCost),
    sellPrice: normalizeCurrency(body.sellPrice ?? current.sellPrice),
    leadTimeSec: Math.max(3, Math.min(120, Math.floor(Number(body.leadTimeSec ?? current.leadTimeSec) || 12))),
    failureRate: Math.min(0.95, normalizeRate(body.failureRate ?? current.failureRate)),
    providerCountryCode: String(body.providerCountryCode ?? current.providerCountryCode ?? "").trim(),
    providerServiceCode: String(body.providerServiceCode ?? current.providerServiceCode ?? "").trim(),
    providerMaxPrice: String(body.providerMaxPrice ?? current.providerMaxPrice ?? "").trim(),
    providerIds: String(body.providerIds ?? current.providerIds ?? "").trim(),
    exceptProviderIds: String(body.exceptProviderIds ?? current.exceptProviderIds ?? "").trim()
  };
}

function sanitizeCountryCreate(body, existingCountries = []) {
  const code = String(body.code || "").trim().toUpperCase();
  const name = String(body.name || "").trim();

  if (!code || !/^[A-Z0-9_-]{2,12}$/.test(code)) {
    throw new Error("country code must be 2-12 chars and use only letters, numbers, _ or -");
  }

  if (!name) {
    throw new Error("country name is required");
  }

  if (existingCountries.some((item) => item.code === code)) {
    throw new Error("country code already exists");
  }

  return sanitizeCountryUpdate(
    {
      ...body,
      code,
      name,
      enabled: body.enabled === undefined ? true : Boolean(body.enabled),
      mockUpstreamCost: body.mockUpstreamCost ?? 0,
      sellPrice: body.sellPrice ?? body.mockUpstreamCost ?? 0,
      leadTimeSec: body.leadTimeSec ?? 12,
      failureRate: body.failureRate ?? 0
    },
    {
      code,
      name,
      enabled: true,
      mockUpstreamCost: 0,
      sellPrice: 0,
      leadTimeSec: 12,
      failureRate: 0,
      providerCountryCode: "",
      providerServiceCode: "",
      providerMaxPrice: "",
      providerIds: "",
      exceptProviderIds: ""
    }
  );
}

function sanitizeRuleUpdate(body, current, countryCode, productCode) {
  const pricingMode = ["fixed", "cost_plus", "rate"].includes(body.pricingMode)
    ? body.pricingMode
    : current?.pricingMode || "fixed";

  return {
    countryCode,
    productCode,
    pricingMode,
    fixedPrice: normalizeCurrency(body.fixedPrice ?? current?.fixedPrice),
    markupAmount: normalizeCurrency(body.markupAmount ?? current?.markupAmount),
    markupRate: Math.max(0, normalizeRate(body.markupRate ?? current?.markupRate, 1)),
    minPrice: normalizeCurrency(body.minPrice ?? current?.minPrice),
    enabled: body.enabled === undefined ? current?.enabled !== false : Boolean(body.enabled)
  };
}

function getRecentSyncLogs(store, limit = 40) {
  return store.syncLogs.slice(0, limit);
}

module.exports = {
  buildCatalog,
  buildOrderPublicView,
  buildStats,
  cancelOrder,
  computeSellPrice,
  createOrder,
  getRecentSyncLogs,
  normalizeCurrency,
  normalizeRate,
  parseJsonBody,
  releaseOrderForRetry,
  sanitizeCountryUpdate,
  sanitizeCountryCreate,
  sanitizeRuleUpdate,
  sendJson,
  sendText,
  serveStatic,
  syncActiveOrders
};
