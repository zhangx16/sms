const crypto = require("crypto");

const providerName = "mock-grizzly-compatible";

function nowIso() {
  return new Date().toISOString();
}

function toIso(timestamp) {
  return new Date(timestamp).toISOString();
}

function pickCountryPrefix(countryCode) {
  return {
    CL: "56",
    TH: "66",
    ID: "62",
    BR: "55"
  }[countryCode] || "99";
}

function buildDemoNumber(countryCode) {
  const prefix = pickCountryPrefix(countryCode);
  const suffix = String(Math.floor(Math.random() * 10 ** 9)).padStart(9, "0");
  return `+${prefix}${suffix}`;
}

function buildResultPayload() {
  return {
    verificationCode: String(Math.floor(Math.random() * 10 ** 6)).padStart(6, "0"),
    messageText: "Mock provider delivered a demo verification payload."
  };
}

function createOrder({ countryCode, leadTimeSec, failureRate }) {
  const now = Date.now();
  const acceptDelayMs = Math.max(1000, Math.min(3000, leadTimeSec * 180));
  const readyDelayMs = Math.max(4000, leadTimeSec * 1000);
  const timeoutDelayMs = readyDelayMs + 15000;
  const outcome = Math.random() < Number(failureRate || 0) ? "timeout" : "fulfilled";

  const supplierOrder = {
    providerName,
    upstreamOrderId: `mock-${countryCode}-${crypto.randomUUID().slice(0, 8)}`,
    assignedNumber: buildDemoNumber(countryCode),
    remoteStatus: "queued",
    outcome,
    acceptedAt: toIso(now + acceptDelayMs),
    readyAt: toIso(now + readyDelayMs),
    timeoutAt: toIso(now + timeoutDelayMs),
    lastPolledAt: null,
    nextPollAt: nowIso(),
    pollCount: 0,
    cancelledAt: null,
    resultPayload: outcome === "fulfilled" ? buildResultPayload() : null
  };

  return {
    supplierOrder,
    snapshot: pollOrder(supplierOrder)
  };
}

function pollOrder(supplierOrder) {
  const now = Date.now();
  const acceptedAt = new Date(supplierOrder.acceptedAt).getTime();
  const readyAt = new Date(supplierOrder.readyAt).getTime();
  const timeoutAt = new Date(supplierOrder.timeoutAt).getTime();

  if (supplierOrder.cancelledAt) {
    return {
      remoteStatus: "cancelled",
      nextPollAt: null,
      message: "Provider confirms the order was cancelled.",
      resultPayload: null
    };
  }

  if (now < acceptedAt) {
    return {
      remoteStatus: "queued",
      nextPollAt: toIso(Math.min(acceptedAt, now + 2500)),
      message: "Order is queued at the provider edge.",
      resultPayload: null
    };
  }

  if (supplierOrder.outcome === "fulfilled") {
    if (now < readyAt) {
      return {
        remoteStatus: "accepted",
        nextPollAt: toIso(Math.min(readyAt, now + 3000)),
        message: "Provider accepted the order and is preparing the result.",
        resultPayload: null
      };
    }

    return {
      remoteStatus: "completed",
      nextPollAt: null,
      message: "Provider returned a demo payload.",
      resultPayload: supplierOrder.resultPayload
    };
  }

  if (now < timeoutAt) {
    return {
      remoteStatus: "accepted",
      nextPollAt: toIso(Math.min(timeoutAt, now + 3000)),
      message: "Provider still has the order in progress.",
      resultPayload: null
    };
  }

  return {
    remoteStatus: "timed_out",
    nextPollAt: null,
    message: "Provider timed out and did not produce a result.",
    resultPayload: null
  };
}

function cancelOrder(supplierOrder) {
  supplierOrder.cancelledAt = nowIso();
  return pollOrder(supplierOrder);
}

module.exports = {
  providerName,
  createOrder,
  pollOrder,
  cancelOrder
};
