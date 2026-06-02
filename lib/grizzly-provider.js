const providerName = "grizzly-handler-api";

function nowIso() {
  return new Date().toISOString();
}

function toIso(timestamp) {
  return new Date(timestamp).toISOString();
}

function readConfig() {
  return {
    baseUrl: String(process.env.GRIZZLY_BASE_URL || "https://api.grizzlysms.com/stubs/handler_api.php").trim(),
    apiKey: String(process.env.GRIZZLY_API_KEY || "").trim(),
    defaultServiceCode: String(process.env.GRIZZLY_SERVICE_CODE || "").trim(),
    defaultCountryCode: String(process.env.GRIZZLY_COUNTRY_CODE || "").trim(),
    defaultMaxPrice: String(process.env.GRIZZLY_MAX_PRICE || "").trim(),
    defaultProviderIds: String(process.env.GRIZZLY_PROVIDER_IDS || "").trim(),
    defaultExceptProviderIds: String(process.env.GRIZZLY_EXCEPT_PROVIDER_IDS || "").trim(),
    priceCeiling: Math.max(0, Number(process.env.GRIZZLY_PRICE_CEILING || 0.1)),
    requestTimeoutMs: Math.max(1000, Number(process.env.GRIZZLY_REQUEST_TIMEOUT_MS || 10000)),
    orderTimeoutSec: Math.max(60, Number(process.env.GRIZZLY_ORDER_TIMEOUT_SEC || 600)),
    cancelStatus: String(process.env.GRIZZLY_CANCEL_STATUS || "-1").trim(),
    finishStatus: String(process.env.GRIZZLY_FINISH_STATUS || "6").trim()
  };
}

function buildProviderError(message, code = "GRIZZLY_ERROR", statusCode = 502) {
  const error = new Error(message);
  error.code = code;
  error.statusCode = statusCode;
  return error;
}

function getCountryConfig(country = {}) {
  const config = readConfig();
  const serviceCode = String(country.providerServiceCode || config.defaultServiceCode || "").trim();
  const providerCountryCode = String(country.providerCountryCode || config.defaultCountryCode || "").trim();
  const maxPrice = String(country.providerMaxPrice || config.defaultMaxPrice || "").trim();
  const providerIds = String(country.providerIds || config.defaultProviderIds || "").trim();
  const exceptProviderIds = String(country.exceptProviderIds || config.defaultExceptProviderIds || "").trim();

  if (!config.apiKey) {
    throw buildProviderError("Grizzly API key is not configured.", "GRIZZLY_CONFIG", 500);
  }

  if (!serviceCode) {
    throw buildProviderError("Grizzly service code is not configured.", "GRIZZLY_CONFIG", 500);
  }

  return {
    ...config,
    serviceCode,
    providerCountryCode,
    maxPrice,
    providerIds,
    exceptProviderIds
  };
}

function parseOptionalNumber(value) {
  if (value === undefined || value === null || String(value).trim() === "") {
    return null;
  }

  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

function formatPriceValue(value) {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric.toFixed(4).replace(/\.?0+$/, "") : "";
}

function parseIdList(value) {
  return String(value || "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function findCheapestProviderRoute(pricePayload, config) {
  const countryKey = String(config.providerCountryCode || "");
  const serviceKey = String(config.serviceCode || "");
  const serviceNode = pricePayload?.[countryKey]?.[serviceKey];
  const allowProviderIds = new Set(parseIdList(config.providerIds));
  const exceptProviderIds = new Set(parseIdList(config.exceptProviderIds));
  const configuredMaxPrice = parseOptionalNumber(config.maxPrice);
  const priceCeiling = Math.min(
    config.priceCeiling,
    configuredMaxPrice === null ? Number.POSITIVE_INFINITY : configuredMaxPrice
  );

  if (!serviceNode) {
    throw buildProviderError(
      `No price data is available for service ${serviceKey} in country ${countryKey}.`,
      "GRIZZLY_PRICE_NOT_FOUND",
      400
    );
  }

  const candidates = [];
  for (const provider of Object.values(serviceNode.providers || {})) {
    const providerId = String(provider?.provider_id || "").trim();
    if (!providerId) {
      continue;
    }

    if (allowProviderIds.size && !allowProviderIds.has(providerId)) {
      continue;
    }

    if (exceptProviderIds.has(providerId)) {
      continue;
    }

    const count = Number(provider?.count || 0);
    if (!(count > 0)) {
      continue;
    }

    for (const price of Array.isArray(provider?.price) ? provider.price : []) {
      const numericPrice = Number(price);
      if (Number.isFinite(numericPrice) && numericPrice >= 0 && numericPrice <= priceCeiling) {
        candidates.push({
          providerId,
          price: numericPrice
        });
      }
    }
  }

  const fallbackNodePrice = Number(serviceNode?.price);
  if (!candidates.length && Number.isFinite(fallbackNodePrice) && fallbackNodePrice >= 0 && fallbackNodePrice <= priceCeiling) {
    return {
      maxPrice: formatPriceValue(fallbackNodePrice),
      providerIds: parseIdList(config.providerIds).join(","),
      selectedPrice: fallbackNodePrice,
      priceCeiling
    };
  }

  if (!candidates.length) {
    throw buildProviderError(
      `No provider route is available at or below $${formatPriceValue(priceCeiling)} for ${serviceKey}/${countryKey}.`,
      "GRIZZLY_PRICE_LIMIT",
      400
    );
  }

  const minPrice = Math.min(...candidates.map((item) => item.price));
  const providerIds = [...new Set(candidates.filter((item) => item.price === minPrice).map((item) => item.providerId))];

  return {
    maxPrice: formatPriceValue(minPrice),
    providerIds: providerIds.join(","),
    selectedPrice: minPrice,
    priceCeiling
  };
}

function summarizePricesV3(pricePayload, config) {
  const countryKey = String(config.providerCountryCode || "");
  const serviceKey = String(config.serviceCode || "");
  const serviceNode = pricePayload?.[countryKey]?.[serviceKey];

  if (!serviceNode) {
    return {
      country: countryKey,
      service: serviceKey,
      available: false,
      minPrice: null,
      totalCount: 0,
      providerIds: []
    };
  }

  const providerEntries = Object.values(serviceNode.providers || {});
  const prices = [];
  let totalCount = 0;
  const minPriceProviderIds = [];

  for (const provider of providerEntries) {
    const providerId = String(provider?.provider_id || "").trim();
    const count = Number(provider?.count || 0);
    if (Number.isFinite(count) && count > 0) {
      totalCount += count;
    }

    for (const price of Array.isArray(provider?.price) ? provider.price : []) {
      const numericPrice = Number(price);
      if (Number.isFinite(numericPrice) && numericPrice >= 0) {
        prices.push({ providerId, price: numericPrice });
      }
    }
  }

  const rootPrice = Number(serviceNode?.price);
  if (Number.isFinite(rootPrice) && rootPrice >= 0) {
    prices.push({ providerId: "", price: rootPrice });
  }

  if (!prices.length) {
    return {
      country: countryKey,
      service: serviceKey,
      available: false,
      minPrice: null,
      totalCount,
      providerIds: []
    };
  }

  const minPrice = Math.min(...prices.map((item) => item.price));
  for (const item of prices) {
    if (item.price === minPrice && item.providerId) {
      minPriceProviderIds.push(item.providerId);
    }
  }

  return {
    country: countryKey,
    service: serviceKey,
    available: true,
    minPrice,
    totalCount: totalCount || Number(serviceNode?.count || 0) || 0,
    providerIds: [...new Set(minPriceProviderIds)]
  };
}

function normalizeResponseText(payload) {
  return String(payload || "").trim();
}

function parseLegacyResponse(rawText) {
  const text = normalizeResponseText(rawText);
  const parts = text.split(":");
  return {
    text,
    keyword: parts[0] || "",
    parts
  };
}

function formatPhoneNumber(number) {
  const digits = String(number || "").replace(/[^\d+]/g, "");
  if (!digits) {
    return "";
  }
  return digits.startsWith("+") ? digits : `+${digits}`;
}

async function requestText(action, params = {}) {
  const config = readConfig();
  if (!config.apiKey) {
    throw buildProviderError("Grizzly API key is not configured.", "GRIZZLY_CONFIG", 500);
  }

  const url = new URL(config.baseUrl);
  url.searchParams.set("api_key", config.apiKey);
  url.searchParams.set("action", action);

  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && String(value).trim() !== "") {
      url.searchParams.set(key, String(value));
    }
  }

  let response;
  try {
    response = await fetch(url, {
      method: "GET",
      signal: AbortSignal.timeout(config.requestTimeoutMs)
    });
  } catch (error) {
    throw buildProviderError(`Grizzly request failed: ${error.message}`, "GRIZZLY_NETWORK", 502);
  }

  const text = normalizeResponseText(await response.text());
  if (!response.ok) {
    const legacyResponse = parseLegacyResponse(text);
    if (isKnownErrorResponse(legacyResponse)) {
      throw mapProviderError(legacyResponse);
    }

    const detail = text ? ` Body: ${text.slice(0, 160)}` : "";
    throw buildProviderError(`Grizzly returned HTTP ${response.status}.${detail}`, "GRIZZLY_HTTP", 502);
  }

  if (!text) {
    throw buildProviderError("Grizzly returned an empty response.", "GRIZZLY_EMPTY", 502);
  }

  return text;
}

async function sendRequest(action, params = {}) {
  return parseLegacyResponse(await requestText(action, params));
}

function mapProviderError(response) {
  const messageMap = {
    BAD_KEY: "Grizzly API key is invalid.",
    BAD_ACTION: "Grizzly rejected the requested action.",
    BAD_SERVICE: "Configured Grizzly service code is invalid.",
    BAD_COUNTRY: "Configured Grizzly country code is invalid.",
    BAD_STATUS: "Configured Grizzly status value is invalid.",
    NO_BALANCE: "Grizzly balance is insufficient.",
    NO_NUMBERS: "Grizzly has no available numbers for the configured route.",
    NO_ACTIVATION: "Grizzly activation no longer exists.",
    ERROR_SQL: "Grizzly reported an internal SQL error.",
    SERVICE_UNAVAILABLE_REGION: "Grizzly rejected the request for the current IP region.",
    "The service is prohibited for sale by administration": "This service is currently prohibited for sale by Grizzly."
  };

  return buildProviderError(
    messageMap[response.keyword] || `Grizzly returned an unexpected response: ${response.text}`,
    response.keyword || "GRIZZLY_ERROR",
    [
      "BAD_KEY",
      "BAD_ACTION",
      "BAD_SERVICE",
      "BAD_COUNTRY",
      "BAD_STATUS",
      "NO_BALANCE",
      "NO_NUMBERS",
      "SERVICE_UNAVAILABLE_REGION",
      "The service is prohibited for sale by administration"
    ].includes(response.keyword)
      ? 400
      : 502
  );
}

function isKnownErrorResponse(response) {
  return [
    "BAD_KEY",
    "BAD_ACTION",
    "BAD_SERVICE",
    "BAD_COUNTRY",
    "BAD_STATUS",
    "NO_BALANCE",
    "NO_NUMBERS",
    "NO_ACTIVATION",
    "ERROR_SQL",
    "SERVICE_UNAVAILABLE_REGION",
    "The service is prohibited for sale by administration"
  ].includes(response.keyword);
}

async function sendJsonRequest(action, params = {}) {
  const text = await requestText(action, params);

  try {
    return JSON.parse(text);
  } catch (error) {
    const legacyResponse = parseLegacyResponse(text);
    if (isKnownErrorResponse(legacyResponse)) {
      throw mapProviderError(legacyResponse);
    }

    throw buildProviderError(`Grizzly ${action} did not return valid JSON.`, "GRIZZLY_BAD_JSON", 502);
  }
}

function normalizeLegacyStatusResponse(response) {
  if (response.keyword === "STATUS_WAIT_CODE") {
    return {
      raw: response.text,
      keyword: response.keyword,
      state: "waiting_code",
      code: null,
      lastCode: null,
      message: "Provider is waiting for the first SMS."
    };
  }

  if (response.keyword === "STATUS_WAIT_RETRY") {
    return {
      raw: response.text,
      keyword: response.keyword,
      state: "waiting_retry",
      code: null,
      lastCode: String(response.parts[1] || "").trim() || null,
      message: "Provider is waiting for a replacement verification SMS."
    };
  }

  if (response.keyword === "STATUS_WAIT_RESEND") {
    return {
      raw: response.text,
      keyword: response.keyword,
      state: "waiting_resend",
      code: null,
      lastCode: null,
      message: "Provider requested an SMS resend before completion."
    };
  }

  if (response.keyword === "STATUS_CANCEL") {
    return {
      raw: response.text,
      keyword: response.keyword,
      state: "cancelled",
      code: null,
      lastCode: null,
      message: "Provider marked the activation as cancelled."
    };
  }

  if (response.keyword === "STATUS_OK") {
    return {
      raw: response.text,
      keyword: response.keyword,
      state: "completed",
      code: String(response.parts.slice(1).join(":") || "").trim() || null,
      lastCode: null,
      message: "Provider returned a verification code."
    };
  }

  throw mapProviderError(response);
}

function getPublicConfig() {
  const config = readConfig();
  const maskedApiKey = config.apiKey ? `***${config.apiKey.slice(-4)}` : "";

  return {
    providerName,
    baseUrl: config.baseUrl,
    apiKeyMasked: maskedApiKey,
    serviceCode: config.defaultServiceCode,
    countryCode: config.defaultCountryCode || "any",
    maxPrice: config.defaultMaxPrice || null,
    priceCeiling: config.priceCeiling,
    providerIds: config.defaultProviderIds || null,
    exceptProviderIds: config.defaultExceptProviderIds || null,
    requestTimeoutMs: config.requestTimeoutMs,
    orderTimeoutSec: config.orderTimeoutSec,
    cancelStatus: config.cancelStatus,
    finishStatus: config.finishStatus
  };
}

async function finalizeActivationIfNeeded(supplierOrder, finishStatus) {
  if (supplierOrder.completedAt) {
    return;
  }

  try {
    const response = await sendRequest("setStatus", {
      id: supplierOrder.upstreamOrderId,
      status: finishStatus
    });
    if (isKnownErrorResponse(response)) {
      throw mapProviderError(response);
    }
    supplierOrder.finishResponse = response.text;
    supplierOrder.completedAt = nowIso();
  } catch (error) {
    supplierOrder.finishResponse = error.message;
    supplierOrder.completedAt = nowIso();
  }
}

async function cancelActivationIfNeeded(supplierOrder, cancelStatus) {
  if (supplierOrder.cancelledAt) {
    return;
  }

  const response = await sendRequest("setStatus", {
    id: supplierOrder.upstreamOrderId,
    status: cancelStatus
  });
  if (isKnownErrorResponse(response)) {
    throw mapProviderError(response);
  }
  supplierOrder.cancelResponse = response.text;
  supplierOrder.cancelledAt = nowIso();
}

async function createOrder({ countryCode, country = {} }) {
  const config = getCountryConfig(country);
  const cheapestRoute = findCheapestProviderRoute(
    (await getPrices({ service: config.serviceCode, country: config.providerCountryCode, version: "v3" })).raw,
    config
  );
  const response = await sendRequest("getNumber", {
    service: config.serviceCode,
    country: config.providerCountryCode,
    maxPrice: cheapestRoute.maxPrice,
    providerIds: cheapestRoute.providerIds,
    exceptProviderIds: config.exceptProviderIds
  });

  if (response.keyword !== "ACCESS_NUMBER" || response.parts.length < 3) {
    throw mapProviderError(response);
  }

  const activationId = String(response.parts[1] || "").trim();
  const assignedNumber = formatPhoneNumber(response.parts.slice(2).join(":"));
  const now = Date.now();

  if (!activationId || !assignedNumber) {
    throw buildProviderError(`Grizzly returned a malformed allocation response: ${response.text}`, "GRIZZLY_MALFORMED", 502);
  }

  const supplierOrder = {
    providerName,
    upstreamOrderId: activationId,
    assignedNumber,
    remoteStatus: "accepted",
    pollCount: 0,
    lastPolledAt: null,
    nextPollAt: nowIso(),
    createdAt: nowIso(),
    expiresAt: toIso(now + config.orderTimeoutSec * 1000),
    cancelledAt: null,
    completedAt: null,
    cancelRequestedAt: null,
    serviceCode: config.serviceCode,
    providerCountryCode: config.providerCountryCode || "any",
    storefrontCountryCode: countryCode,
    maxPrice: cheapestRoute.maxPrice || null,
    providerIds: cheapestRoute.providerIds || null,
    exceptProviderIds: config.exceptProviderIds || null,
    selectedPrice: cheapestRoute.selectedPrice,
    priceCeiling: cheapestRoute.priceCeiling,
    rawCreateResponse: response.text
  };

  return {
    supplierOrder,
    snapshot: {
      remoteStatus: "accepted",
      nextPollAt: supplierOrder.nextPollAt,
      message: `Created Grizzly activation ${activationId}.`,
      resultPayload: null
    }
  };
}

async function pollOrder(supplierOrder) {
  const config = readConfig();
  const now = Date.now();
  const expiresAt = supplierOrder.expiresAt ? new Date(supplierOrder.expiresAt).getTime() : 0;

  if (supplierOrder.cancelledAt) {
    return {
      remoteStatus: "cancelled",
      nextPollAt: null,
      message: "Provider confirms the activation was cancelled.",
      resultPayload: null
    };
  }

  if (expiresAt && now >= expiresAt) {
    try {
      supplierOrder.cancelRequestedAt = nowIso();
      await cancelActivationIfNeeded(supplierOrder, config.cancelStatus);
    } catch (error) {
      supplierOrder.cancelResponse = error.message;
      supplierOrder.releaseRequestedAt = supplierOrder.releaseRequestedAt || nowIso();
    }

    return {
      remoteStatus: "timed_out",
      nextPollAt:
        supplierOrder.releaseRequestedAt && !supplierOrder.cancelledAt ? toIso(now + 30_000) : null,
      message:
        supplierOrder.releaseRequestedAt && !supplierOrder.cancelledAt
          ? "Activation exceeded the local timeout window. Cancellation will keep retrying."
          : "Activation exceeded the local timeout window and was cancelled.",
      resultPayload: null
    };
  }

  const response = await sendRequest("getStatus", {
    id: supplierOrder.upstreamOrderId
  });

  if (
    response.keyword === "STATUS_WAIT_CODE" ||
    response.keyword === "STATUS_WAIT_RETRY" ||
    response.keyword === "STATUS_WAIT_RESEND"
  ) {
    return {
      remoteStatus: "accepted",
      nextPollAt: toIso(now + 5000),
      message:
        response.keyword === "STATUS_WAIT_RESEND"
          ? "Provider requested an SMS resend before completion."
          : "Provider is still waiting for the verification SMS.",
      resultPayload: null
    };
  }

  if (response.keyword === "STATUS_OK") {
    const verificationCode = String(response.parts.slice(1).join(":") || "").trim();
    let statusV2 = null;

    try {
      statusV2 = await getActivationStatusV2(supplierOrder.upstreamOrderId);
    } catch (error) {
      statusV2 = null;
    }

    await finalizeActivationIfNeeded(supplierOrder, config.finishStatus);

    return {
      remoteStatus: "completed",
      nextPollAt: null,
      message: "Provider returned the verification code.",
      resultPayload: {
        verificationCode: statusV2?.code || verificationCode,
        messageText: statusV2?.text || response.text,
        receivedAt: statusV2?.dateTime || null,
        verificationType: statusV2?.verificationType ?? null,
        call: statusV2?.call || null
      }
    };
  }

  if (response.keyword === "STATUS_CANCEL") {
    return {
      remoteStatus: supplierOrder.cancelRequestedAt ? "cancelled" : "timed_out",
      nextPollAt: null,
      message: supplierOrder.cancelRequestedAt
        ? "Provider marked the activation as cancelled."
        : "Provider closed the activation without returning a code.",
      resultPayload: null
    };
  }

  throw mapProviderError(response);
}

async function setActivationStatus({ id, status, forward }) {
  if (!String(id || "").trim()) {
    throw buildProviderError("Activation id is required.", "GRIZZLY_INPUT", 400);
  }

  if (!["-1", "1", "6", "8"].includes(String(status))) {
    throw buildProviderError("Unsupported activation status.", "GRIZZLY_INPUT", 400);
  }

  const response = await sendRequest("setStatus", {
    id,
    status,
    forward
  });

  if (isKnownErrorResponse(response)) {
    throw mapProviderError(response);
  }

  return {
    raw: response.text,
    keyword: response.keyword,
    parts: response.parts
  };
}

async function getActivationStatus(id) {
  if (!String(id || "").trim()) {
    throw buildProviderError("Activation id is required.", "GRIZZLY_INPUT", 400);
  }

  const response = await sendRequest("getStatus", { id });
  if (isKnownErrorResponse(response)) {
    throw mapProviderError(response);
  }

  return normalizeLegacyStatusResponse(response);
}

async function getActivationStatusV2(id) {
  if (!String(id || "").trim()) {
    throw buildProviderError("Activation id is required.", "GRIZZLY_INPUT", 400);
  }

  const payload = await sendJsonRequest("getStatusV2", { id });
  return {
    raw: payload,
    state: payload?.sms?.code ? "completed" : "waiting",
    code: payload?.sms?.code || null,
    text: payload?.sms?.text || null,
    dateTime: payload?.sms?.dateTime || null,
    verificationType: payload?.verificationType ?? null,
    call: payload?.call || null
  };
}

async function getActiveActivations() {
  const payload = await sendJsonRequest("getActiveActivations");
  const items = Array.isArray(payload) ? payload.filter(Boolean) : [];

  return {
    count: items.length,
    items
  };
}

async function getBalance() {
  const response = await sendRequest("getBalance");
  if (isKnownErrorResponse(response)) {
    throw mapProviderError(response);
  }

  if (response.keyword !== "ACCESS_BALANCE") {
    throw mapProviderError(response);
  }

  return {
    raw: response.text,
    balance: Number(response.parts[1] || 0)
  };
}

async function getPrices({ service, country, version = "v3" } = {}) {
  const config = readConfig();
  const actionMap = {
    v1: "getPrices",
    v2: "getPricesV2",
    v3: "getPricesV3"
  };
  const normalizedVersion = String(version || "v3").toLowerCase();
  const action = actionMap[normalizedVersion];

  if (!action) {
    throw buildProviderError("Unsupported price API version.", "GRIZZLY_INPUT", 400);
  }

  return {
    version: normalizedVersion,
    service: String(service || config.defaultServiceCode || "").trim(),
    country: String(country || config.defaultCountryCode || "").trim(),
    raw: await sendJsonRequest(action, {
      service: String(service || config.defaultServiceCode || "").trim(),
      country: String(country || config.defaultCountryCode || "").trim()
    })
  };
}

async function getCountryPriceSummary(country = {}) {
  const config = getCountryConfig(country);
  const payload = await getPrices({
    service: config.serviceCode,
    country: config.providerCountryCode,
    version: "v3"
  });

  return summarizePricesV3(payload.raw, config);
}

async function getCountryPriceSummaries(countries = []) {
  const results = await Promise.all(
    countries.map(async (country) => {
      try {
        return {
          code: country.code,
          name: country.name,
          providerCountryCode: country.providerCountryCode || "",
          summary: await getCountryPriceSummary(country)
        };
      } catch (error) {
        return {
          code: country.code,
          name: country.name,
          providerCountryCode: country.providerCountryCode || "",
          error: error.message
        };
      }
    })
  );

  const byCode = {};
  for (const item of results) {
    byCode[item.code] = item;
  }

  return {
    items: results,
    byCode
  };
}

async function getServicesList() {
  return sendJsonRequest("getServicesList");
}

async function getCountries() {
  return sendJsonRequest("getCountries");
}

async function cancelOrder(supplierOrder) {
  const config = readConfig();
  supplierOrder.cancelRequestedAt = nowIso();

  try {
    const response = await sendRequest("setStatus", {
      id: supplierOrder.upstreamOrderId,
      status: config.cancelStatus
    });
    if (isKnownErrorResponse(response)) {
      throw mapProviderError(response);
    }
    supplierOrder.cancelResponse = response.text;
  } catch (error) {
    const timedOutAndClosed = error.code === "BAD_ACTION" && supplierOrder.remoteStatus === "timed_out";
    if (error.code !== "NO_ACTIVATION" && !timedOutAndClosed) {
      throw error;
    }
    supplierOrder.cancelResponse = error.message;
  }

  supplierOrder.cancelledAt = nowIso();
  return {
    remoteStatus: "cancelled",
    nextPollAt: null,
    message: "Cancellation request sent to Grizzly.",
    resultPayload: null
  };
}

module.exports = {
  providerName,
  createOrder,
  pollOrder,
  cancelOrder,
  setActivationStatus,
  getActivationStatus,
  getActivationStatusV2,
  getActiveActivations,
  getBalance,
  getPrices,
  getCountryPriceSummary,
  getCountryPriceSummaries,
  getServicesList,
  getCountries,
  getPublicConfig
};
