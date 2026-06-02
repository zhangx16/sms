const adminTokenInput = document.querySelector("#adminTokenInput");
const adminLoginPanel = document.querySelector("#adminLoginPanel");
const adminContent = document.querySelector("#adminContent");
const adminLoginBtn = document.querySelector("#adminLoginBtn");
const adminLoginHint = document.querySelector("#adminLoginHint");
const adminLogoutBtn = document.querySelector("#adminLogoutBtn");
const loadConfigBtn = document.querySelector("#loadConfigBtn");
const syncNowBtn = document.querySelector("#syncNowBtn");
const resetDemoBtn = document.querySelector("#resetDemoBtn");
const adminStats = document.querySelector("#adminStats");
const adminBalanceHint = document.querySelector("#adminBalanceHint");

const cardMeta = document.querySelector("#cardMeta");
const cardTotalValue = document.querySelector("#cardTotalValue");
const cardActiveValue = document.querySelector("#cardActiveValue");
const cardUnusedValue = document.querySelector("#cardUnusedValue");
const cardUsedValue = document.querySelector("#cardUsedValue");
const cardLookupInput = document.querySelector("#cardLookupInput");
const lookupCardBtn = document.querySelector("#lookupCardBtn");
const deleteLookupCardBtn = document.querySelector("#deleteLookupCardBtn");
const cardLookupResult = document.querySelector("#cardLookupResult");
const manualCardInput = document.querySelector("#manualCardInput");
const createManualCardBtn = document.querySelector("#createManualCardBtn");
const cardBatchCountInput = document.querySelector("#cardBatchCountInput");
const cardBatchPrefixInput = document.querySelector("#cardBatchPrefixInput");
const cardBatchLengthInput = document.querySelector("#cardBatchLengthInput");
const generateCardsBtn = document.querySelector("#generateCardsBtn");
const exportGeneratedCardsBtn = document.querySelector("#exportGeneratedCardsBtn");
const exportUnusedCardsBtn = document.querySelector("#exportUnusedCardsBtn");
const cardSearchInput = document.querySelector("#cardSearchInput");
const cardSearchMeta = document.querySelector("#cardSearchMeta");
const cardBatchOutput = document.querySelector("#cardBatchOutput");
const activeCardMeta = document.querySelector("#activeCardMeta");
const toggleActiveCardsBtn = document.querySelector("#toggleActiveCardsBtn");
const activeCardsBody = document.querySelector("#activeCardsBody");
const activeCardTableBody = document.querySelector("#activeCardTableBody");
const unusedCardMeta = document.querySelector("#unusedCardMeta");
const toggleUnusedCardsBtn = document.querySelector("#toggleUnusedCardsBtn");
const unusedCardsBody = document.querySelector("#unusedCardsBody");
const unusedCardTableBody = document.querySelector("#unusedCardTableBody");
const usedCardMeta = document.querySelector("#usedCardMeta");
const toggleUsedCardsBtn = document.querySelector("#toggleUsedCardsBtn");
const usedCardsBody = document.querySelector("#usedCardsBody");
const usedCardTableBody = document.querySelector("#usedCardTableBody");

const newCountryCodeInput = document.querySelector("#newCountryCodeInput");
const newCountryNameInput = document.querySelector("#newCountryNameInput");
const newProviderCountryCodeInput = document.querySelector("#newProviderCountryCodeInput");
const newCountryEnabledInput = document.querySelector("#newCountryEnabledInput");
const countrySearchInput = document.querySelector("#countrySearchInput");
const createCountryBtn = document.querySelector("#createCountryBtn");
const refreshCountryPricesBtn = document.querySelector("#refreshCountryPricesBtn");
const toggleCountriesBtn = document.querySelector("#toggleCountriesBtn");
const countriesSectionBody = document.querySelector("#countriesSectionBody");
const countryTableBody = document.querySelector("#countryTableBody");
const countryRowTemplate = document.querySelector("#countryRowTemplate");
const providerCountryOptions = document.querySelector("#providerCountryOptions");

const orderSearchInput = document.querySelector("#orderSearchInput");
const orderStatusFilterSelect = document.querySelector("#orderStatusFilterSelect");
const toggleOrdersBtn = document.querySelector("#toggleOrdersBtn");
const ordersSectionBody = document.querySelector("#ordersSectionBody");
const orderRecordList = document.querySelector("#orderRecordList");
const logSearchInput = document.querySelector("#logSearchInput");
const toggleLogsBtn = document.querySelector("#toggleLogsBtn");
const logsSectionBody = document.querySelector("#logsSectionBody");
const syncLogList = document.querySelector("#syncLogList");
const workerMeta = document.querySelector("#workerMeta");
const toast = document.querySelector("#toast");

let config = null;
let lastGeneratedCodes = [];
let toastTimer = null;
let adminToken = "";
let countryPriceMap = {};
let lookupCardCode = "";
let providerBalanceTimer = null;
let currentBalance = null;
let providerCountries = [];

function showToast(message) {
  toast.textContent = message;
  toast.classList.add("show");

  if (toastTimer) {
    clearTimeout(toastTimer);
  }

  toastTimer = setTimeout(() => {
    toast.classList.remove("show");
  }, 1800);
}

function getToken() {
  return adminToken;
}

function formatMoney(value) {
  return `$${Number(value || 0).toFixed(3)}`;
}

function formatDateTime(value) {
  if (!value) {
    return "-";
  }

  return new Date(value).toLocaleString("zh-CN", { hour12: false });
}

function formatStatus(status) {
  return {
    created: "created",
    submitted: "submitted",
    waiting_result: "waiting_result",
    fulfilled: "fulfilled",
    timeout_refunded: "timeout_refunded",
    cancelled: "cancelled",
    sync_failed: "sync_failed"
  }[status] || status || "-";
}

function downloadText(filename, text) {
  const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

function normalizeSearchText(value) {
  return String(value || "").trim().toLowerCase();
}

function renderProviderCountryOptions() {
  if (!providerCountryOptions) {
    return;
  }

  providerCountryOptions.innerHTML = providerCountries
    .map((country) => {
      const label = country.eng || country.chn || country.rus || String(country.id || "");
      return `<option value="${country.id}">${label}</option>`;
    })
    .join("");
}

function setCollapsibleState(button, body, expanded, labels) {
  if (!button || !body) {
    return;
  }

  body.classList.toggle("hidden", !expanded);
  button.setAttribute("aria-expanded", expanded ? "true" : "false");
  button.textContent = expanded ? labels.collapse : labels.expand;
}

function renderCardLookupResult(payload) {
  if (!cardLookupResult) {
    return;
  }

  if (!payload?.card) {
    lookupCardCode = "";
    cardLookupResult.classList.add("muted");
    cardLookupResult.textContent = "输入卡密后查看相关信息。";
    return;
  }

  lookupCardCode = payload.card.code;
  cardLookupResult.classList.remove("muted");
  const order = payload.order;
  const logs = Array.isArray(payload.syncLogs) ? payload.syncLogs.slice(0, 3) : [];
  const logsHtml = logs.length
    ? logs
        .map(
          (log) => `
            <div class="lookup-log-row">
              <span>${formatDateTime(log.at)}</span>
              <strong>${log.event || "-"}</strong>
              <span>${log.message || "-"}</span>
            </div>
          `
        )
        .join("")
    : `<div class="lookup-log-row"><span>-</span><strong>暂无日志</strong><span>-</span></div>`;

  cardLookupResult.innerHTML = `
    <div class="lookup-grid">
      <div><span>卡密</span><strong class="mono-text">${payload.card.code}</strong></div>
      <div><span>状态</span><strong>${payload.card.status}</strong></div>
      <div><span>订单</span><strong class="mono-text">${order?.id || "-"}</strong></div>
      <div><span>国家</span><strong>${order?.countryCode || payload.card.usedCountryCode || "-"}</strong></div>
      <div><span>号码</span><strong class="mono-text">${order?.supplierState?.assignedNumber || "-"}</strong></div>
      <div><span>验证码</span><strong class="mono-text">${order?.resultPayload?.verificationCode || "-"}</strong></div>
    </div>
    <div class="lookup-logs">${logsHtml}</div>
  `;
}

async function adminRequest(url, options = {}) {
  const headers = {
    "x-admin-token": getToken(),
    ...(options.headers || {})
  };

  const response = await fetch(url, { ...options, headers });
  const data = await response.json();

  if (!response.ok) {
    throw new Error(data?.error || "Request failed");
  }

  return data;
}

function renderCardMeta(cardStats) {
  if (!cardMeta) {
    return;
  }

  if (!cardStats) {
    cardMeta.textContent = "当前没有卡密数据。";
    return;
  }

  cardMeta.textContent = `共 ${cardStats.total ?? 0} 张，未使用 ${cardStats.unused ?? 0}，处理中 ${cardStats.allocating ?? 0}，已使用 ${cardStats.used ?? 0}。`;
  if (cardTotalValue) {
    cardTotalValue.textContent = String(cardStats.total ?? 0);
  }
  if (cardUnusedValue) {
    cardUnusedValue.textContent = String(cardStats.unused ?? 0);
  }
  if (cardUsedValue) {
    cardUsedValue.textContent = String(cardStats.used ?? 0);
  }
}

function buildCardRow(card, kind = "default") {
  const usedClass = card.status === "used" ? "strike-text" : "";
  const usedRowClass = card.status === "used" ? "row-used" : "";
  return `
    <tr class="${usedRowClass} card-row-action" data-card-code="${card.code}" title="点击查看这张卡密">
      <td><span class="mono-text ${usedClass}">${card.code}</span></td>
      <td><span class="status-pill" data-status="${card.status}">${card.status}</span></td>
      <td>${formatDateTime(kind === "used" ? card.usedAt || card.allocatedAt : card.createdAt)}</td>
      <td>${card.usedByOrderId ? card.usedByOrderId.slice(0, 8) : "-"}</td>
      <td>${card.usedCountryCode || "-"}</td>
      <td>${card.supplierReference || "-"}</td>
    </tr>
  `;
}

function renderCardTable(cards) {
  if (!activeCardTableBody || !unusedCardTableBody || !usedCardTableBody) {
    return;
  }

  const search = normalizeSearchText(cardSearchInput?.value);
  const orderMap = new Map((config?.recentOrders || []).map((order) => [order.id, order]));
  const filteredCards = (cards || []).filter((card) => {
    const haystack = normalizeSearchText(
      `${card.code} ${card.usedByOrderId || ""} ${card.usedCountryCode || ""} ${card.supplierReference || ""}`
    );
    return !search || haystack.includes(search);
  });

  const activeCards = [];
  const unusedCards = [];
  const usedCards = [];

  for (const card of filteredCards) {
    const linkedOrder = card.usedByOrderId ? orderMap.get(card.usedByOrderId) : null;
    const isActiveOrder = linkedOrder && ["created", "submitted", "waiting_result"].includes(linkedOrder.status);

    if (card.status === "unused") {
      unusedCards.push(card);
    } else if (isActiveOrder || card.status === "allocating") {
      activeCards.push(card);
    } else {
      usedCards.push(card);
    }
  }

  activeCardMeta.textContent = `进行中的卡密 ${activeCards.length} 张，默认收起。`;
  unusedCardMeta.textContent = `未使用卡密 ${unusedCards.length} 张，默认收起。`;
  usedCardMeta.textContent = `已使用卡密 ${usedCards.length} 张，默认收起。`;
  if (cardActiveValue) {
    cardActiveValue.textContent = String(activeCards.length);
  }
  if (cardSearchMeta) {
    cardSearchMeta.textContent = filteredCards.length
      ? `当前显示 ${filteredCards.length} 张卡密，点击卡密行可直接带入上方查询框。`
      : "当前没有匹配卡密。";
  }

  activeCardTableBody.innerHTML = activeCards.length
    ? activeCards.map((card) => buildCardRow(card)).join("")
    : `<tr><td colspan="6">当前没有进行中的卡密。</td></tr>`;

  unusedCardTableBody.innerHTML = unusedCards.length
    ? unusedCards.map((card) => buildCardRow(card)).join("")
    : `<tr><td colspan="6">暂无未使用卡密。</td></tr>`;

  usedCardTableBody.innerHTML = usedCards.length
    ? usedCards.map((card) => buildCardRow(card, "used")).join("")
    : `<tr><td colspan="6">暂无已使用卡密。</td></tr>`;

  for (const row of document.querySelectorAll(".card-row-action")) {
    row.addEventListener("click", async () => {
      const code = row.dataset.cardCode;
      if (!code || !cardLookupInput) {
        return;
      }

      cardLookupInput.value = code;
      await lookupCardBtn.click();
      cardLookupInput.scrollIntoView({ behavior: "smooth", block: "center" });
    });
  }
}

function renderAdminStats(stats) {
  if (!adminStats) {
    return;
  }

  const items = [
    { label: "订单总数", value: stats.orderCount ?? 0 },
    { label: "进行中", value: stats.activeCount ?? 0 },
    { label: "成功", value: stats.fulfilledCount ?? 0 },
    { label: "退款", value: formatMoney(stats.refundAmount ?? 0) },
    { label: "Grizzly 余额", value: currentBalance === null ? "-" : formatMoney(currentBalance) }
  ];

  adminStats.innerHTML = items
    .map(
      (item) => `
        <article class="metric-card">
          <p>${item.label}</p>
          <strong>${item.value}</strong>
        </article>
      `
    )
    .join("");
}

async function refreshProviderBalance(silent = false) {
  try {
    const data = await adminRequest("api/admin/provider/balance");
    currentBalance = Number(data.balance);
    if (adminBalanceHint) {
      adminBalanceHint.textContent = `Grizzly 余额 $${currentBalance.toFixed(4)}，自动刷新中。`;
    }
    if (config?.stats) {
      renderAdminStats(config.stats);
    }
  } catch (error) {
    if (adminBalanceHint) {
      adminBalanceHint.textContent = `余额刷新失败：${error.message}`;
    }
    if (!silent) {
      showToast(error.message);
    }
  }
}

function renderWorkerMeta(workerState) {
  if (!workerMeta) {
    return;
  }

  if (!workerState) {
    workerMeta.textContent = "没有 worker 状态。";
    return;
  }

  const lastRun = workerState.lastRunAt
    ? new Date(workerState.lastRunAt).toLocaleString("zh-CN", { hour12: false })
    : "尚未运行";
  const errorPart = workerState.lastError ? `，最近错误：${workerState.lastError}` : "";
  workerMeta.textContent = `轮询周期 ${workerState.pollIntervalMs}ms，最近运行 ${lastRun}，本轮处理 ${workerState.lastProcessedCount} 单，变更 ${workerState.lastChangedCount} 单${errorPart}。`;
}

function renderOrderRecords(orders) {
  if (!orderRecordList) {
    return;
  }

  orderRecordList.innerHTML = "";
  const search = normalizeSearchText(orderSearchInput?.value);
  const statusFilter = orderStatusFilterSelect?.value || "all";
  const filteredOrders = (orders || []).filter((order) => {
    const matchesStatus = statusFilter === "all" || order.status === statusFilter;
    const haystack = normalizeSearchText(
      `${order.id} ${order.accessCardCode || ""} ${order.countryCode} ${order.supplierReference || ""} ${order.supplierState?.assignedNumber || ""} ${order.resultPayload?.verificationCode || ""} ${order.resultPayload?.messageText || ""}`
    );
    const matchesSearch = !search || haystack.includes(search);
    return matchesStatus && matchesSearch;
  });

  if (!filteredOrders.length) {
    orderRecordList.innerHTML = `<p class="muted">暂无订单记录。</p>`;
    return;
  }

  for (const order of filteredOrders) {
    const details = document.createElement("details");
    details.className = "detail-card";
    const timelineHtml = (order.timeline || [])
      .map(
        (item) => `
          <div class="detail-timeline-row">
            <strong>${formatStatus(item.status)}</strong>
            <span>${item.note}</span>
            <span>${formatDateTime(item.at)}</span>
          </div>
        `
      )
      .join("");

    details.innerHTML = `
      <summary class="detail-summary">
        <span>${formatDateTime(order.createdAt)}</span>
        <span class="mono-text">${order.id.slice(0, 8)}</span>
        <span>${order.countryCode}</span>
        <span class="status-pill" data-status="${order.status}">${formatStatus(order.status)}</span>
        <span>${order.resultPayload?.verificationCode || "-"}</span>
      </summary>
      <div class="detail-body">
        <div class="detail-grid">
          <div><span>号码</span><strong class="mono-text">${order.supplierState?.assignedNumber || "-"}</strong></div>
          <div><span>验证码</span><strong class="mono-text">${order.resultPayload?.verificationCode || "-"}</strong></div>
          <div><span>上游引用</span><strong class="mono-text">${order.supplierReference || "-"}</strong></div>
          <div><span>远端状态</span><strong>${order.supplierState?.remoteStatus || "-"}</strong></div>
          <div><span>实际成交价</span><strong>${order.supplierState?.selectedPrice ?? "-"}</strong></div>
          <div><span>价格上限</span><strong>${order.supplierState?.priceCeiling ?? "-"}</strong></div>
          <div><span>命中 provider</span><strong class="mono-text">${order.supplierState?.providerIds || "-"}</strong></div>
          <div><span>最后更新</span><strong>${formatDateTime(order.updatedAt)}</strong></div>
          <div><span>异常</span><strong>${order.failureReason || "-"}</strong></div>
        </div>
        <p class="detail-message">${order.resultPayload?.messageText || order.failureReason || "无额外说明"}</p>
        <div class="detail-timeline">${timelineHtml || "<p class='muted'>暂无时间线。</p>"}</div>
      </div>
    `;
    orderRecordList.appendChild(details);
  }
}

function renderSyncLogs(syncLogs) {
  if (!syncLogList) {
    return;
  }

  syncLogList.innerHTML = "";
  const search = normalizeSearchText(logSearchInput?.value);
  const filteredLogs = (syncLogs || []).filter((log) => {
    const haystack = normalizeSearchText(
      `${log.orderId || ""} ${log.direction || ""} ${log.event || ""} ${log.remoteStatus || ""} ${log.localStatus || ""} ${log.message || ""}`
    );
    return !search || haystack.includes(search);
  });

  if (!filteredLogs.length) {
    syncLogList.innerHTML = `<p class="muted">暂无同步日志。</p>`;
    return;
  }

  for (const log of filteredLogs) {
    const details = document.createElement("details");
    details.className = "detail-card";
    details.innerHTML = `
      <summary class="detail-summary">
        <span>${formatDateTime(log.at)}</span>
        <span class="mono-text">${log.orderId ? log.orderId.slice(0, 8) : "-"}</span>
        <span>${log.direction || "-"}</span>
        <span>${log.event || "-"}</span>
        <span>${log.remoteStatus || "-"}</span>
        <span>${log.localStatus || "-"}</span>
      </summary>
      <div class="detail-body">
        <p class="detail-message">${log.message || "-"}</p>
      </div>
    `;
    syncLogList.appendChild(details);
  }
}

function renderCountryTable() {
  if (!countryTableBody) {
    return;
  }

  countryTableBody.innerHTML = "";
  const search = normalizeSearchText(countrySearchInput?.value);
  const filteredCountries = (config.countries || []).filter((country) => {
    const haystack = normalizeSearchText(`${country.code} ${country.name} ${country.providerCountryCode || ""}`);
    return !search || haystack.includes(search);
  });

  for (const country of filteredCountries) {
    const fragment = countryRowTemplate.content.cloneNode(true);
    const row = fragment.querySelector("tr");
    const livePrice = countryPriceMap[country.code];

    fragment.querySelector('[data-field="country"]').textContent = `${country.code} · ${country.name}`;
    fragment.querySelector('[data-field="enabledLabel"]').innerHTML = `<span class="status-pill" data-status="${country.enabled ? "active" : "inactive"}">${country.enabled ? "已上架" : "已下架"}</span>`;
    fragment.querySelector('[data-field="providerCountryCode"]').value = country.providerCountryCode || "";
    fragment.querySelector('[data-field="livePrice"]').textContent = livePrice?.error
      ? `错误: ${livePrice.error}`
      : livePrice?.summary?.available
        ? `$${Number(livePrice.summary.minPrice).toFixed(3)} · ${livePrice.summary.totalCount}`
        : "未获取";

    row.querySelector('[data-action="save-country"]').addEventListener("click", async () => {
      const payload = {
        providerCountryCode: row.querySelector('[data-field="providerCountryCode"]').value.trim()
      };

      try {
        await adminRequest(`api/admin/countries/${country.code}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload)
        });
        await loadConfig();
        await loadCountryPrices();
        showToast(`${country.name} 已保存`);
      } catch (error) {
        showToast(error.message);
      }
    });

    const toggleButton = row.querySelector('[data-action="toggle-country"]');
    toggleButton.textContent = country.enabled ? "下架" : "上架";
    toggleButton.addEventListener("click", async () => {
      try {
        await adminRequest(`api/admin/countries/${country.code}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            enabled: !country.enabled
          })
        });
        await loadConfig();
        await loadCountryPrices();
        showToast(`${country.name} 已${country.enabled ? "下架" : "上架"}`);
      } catch (error) {
        showToast(error.message);
      }
    });

    countryTableBody.appendChild(fragment);
  }
}

async function loadConfig() {
  config = await adminRequest("api/admin/config");
  renderAdminStats(config.stats);
  renderCardMeta(config.cardStats);
  renderCardTable(config.cards);
  renderWorkerMeta(config.workerState);
  renderSyncLogs(config.syncLogs);
  renderOrderRecords(config.recentOrders);
  renderCountryTable();
}

async function loadCountryPrices() {
  const data = await adminRequest("api/admin/provider/country-prices");
  countryPriceMap = data.byCode || {};
  renderCountryTable();
}

async function loadProviderCountries() {
  try {
    const data = await adminRequest("api/admin/provider/countries");
    providerCountries = Object.values(data || {});
  } catch (error) {
    providerCountries = [];
  }

  renderProviderCountryOptions();
}

function rerenderFilters() {
  if (!config) {
    return;
  }

  renderCardTable(config.cards);
  renderOrderRecords(config.recentOrders);
  renderSyncLogs(config.syncLogs);
}

function setAuthenticated(authenticated) {
  adminLoginPanel.classList.toggle("hidden", authenticated);
  adminContent.classList.toggle("hidden", !authenticated);
}

adminLoginBtn.addEventListener("click", async () => {
  const candidate = adminTokenInput.value.trim();
  if (!candidate) {
    showToast("请先输入管理员密码");
    return;
  }

  adminToken = candidate;

  try {
    await loadConfig();
    await refreshProviderBalance(true);
    if (providerBalanceTimer) {
      clearInterval(providerBalanceTimer);
    }
    providerBalanceTimer = setInterval(() => {
      refreshProviderBalance(true);
    }, 30000);
    await loadProviderCountries();
    await loadCountryPrices();
    setAuthenticated(true);
    adminLoginHint.textContent = "密码校验通过，后台数据已加载。";
    showToast("已进入后台");
  } catch (error) {
    adminToken = "";
    adminLoginHint.textContent = "密码错误或后台不可用，请重新输入。";
    showToast(error.message);
  }
});

adminTokenInput.addEventListener("keydown", async (event) => {
  if (event.key !== "Enter") {
    return;
  }

  event.preventDefault();
  await adminLoginBtn.click();
});

adminLogoutBtn.addEventListener("click", () => {
  adminToken = "";
  config = null;
  countryPriceMap = {};
  providerCountries = [];
  lastGeneratedCodes = [];
  currentBalance = null;
  if (providerBalanceTimer) {
    clearInterval(providerBalanceTimer);
    providerBalanceTimer = null;
  }
  adminTokenInput.value = "";
  setAuthenticated(false);
  adminLoginHint.textContent = "未登录前不会请求或展示后台数据。";
  showToast("已退出后台");
});

cardSearchInput.addEventListener("input", rerenderFilters);
countrySearchInput.addEventListener("input", () => {
  renderCountryTable();
});
orderSearchInput.addEventListener("input", rerenderFilters);
orderStatusFilterSelect.addEventListener("change", rerenderFilters);
logSearchInput.addEventListener("input", rerenderFilters);

toggleActiveCardsBtn.addEventListener("click", () => {
  const expanded = toggleActiveCardsBtn.getAttribute("aria-expanded") !== "true";
  setCollapsibleState(toggleActiveCardsBtn, activeCardsBody, expanded, {
    expand: "展开进行中的卡密",
    collapse: "收起进行中的卡密"
  });
});

toggleUnusedCardsBtn.addEventListener("click", () => {
  const expanded = toggleUnusedCardsBtn.getAttribute("aria-expanded") !== "true";
  setCollapsibleState(toggleUnusedCardsBtn, unusedCardsBody, expanded, {
    expand: "展开未使用卡密",
    collapse: "收起未使用卡密"
  });
});

toggleUsedCardsBtn.addEventListener("click", () => {
  const expanded = toggleUsedCardsBtn.getAttribute("aria-expanded") !== "true";
  setCollapsibleState(toggleUsedCardsBtn, usedCardsBody, expanded, {
    expand: "展开已使用卡密",
    collapse: "收起已使用卡密"
  });
});

toggleCountriesBtn.addEventListener("click", () => {
  const expanded = toggleCountriesBtn.getAttribute("aria-expanded") !== "true";
  setCollapsibleState(toggleCountriesBtn, countriesSectionBody, expanded, {
    expand: "展开国家代码",
    collapse: "收起国家代码"
  });
});

toggleOrdersBtn.addEventListener("click", () => {
  const expanded = toggleOrdersBtn.getAttribute("aria-expanded") !== "true";
  setCollapsibleState(toggleOrdersBtn, ordersSectionBody, expanded, {
    expand: "展开订单记录",
    collapse: "收起订单记录"
  });
});

toggleLogsBtn.addEventListener("click", () => {
  const expanded = toggleLogsBtn.getAttribute("aria-expanded") !== "true";
  setCollapsibleState(toggleLogsBtn, logsSectionBody, expanded, {
    expand: "展开同步日志",
    collapse: "收起同步日志"
  });
});

loadConfigBtn.addEventListener("click", async () => {
  try {
    await loadConfig();
    showToast("后台数据已刷新");
  } catch (error) {
    showToast(error.message);
  }
});

syncNowBtn.addEventListener("click", async () => {
  try {
    await adminRequest("api/admin/sync-now", { method: "POST" });
    await loadConfig();
    showToast("已手动触发同步");
  } catch (error) {
    showToast(error.message);
  }
});

resetDemoBtn.addEventListener("click", async () => {
  try {
    await adminRequest("api/admin/reset-demo", { method: "POST" });
    await loadConfig();
    lastGeneratedCodes = [];
    cardBatchOutput.textContent = "这里会显示新生成的卡密，方便直接复制。";
    showToast("演示数据已重置");
  } catch (error) {
    showToast(error.message);
  }
});

createManualCardBtn.addEventListener("click", async () => {
  const code = manualCardInput.value.trim();
  if (!code) {
    showToast("请先输入卡密");
    return;
  }

  try {
    const data = await adminRequest("api/admin/cards", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code })
    });
    lastGeneratedCodes = data.createdCodes || [];
    cardBatchOutput.textContent = lastGeneratedCodes.join("\n");
    manualCardInput.value = "";
    await loadConfig();
    showToast("卡密已新增");
  } catch (error) {
    showToast(error.message);
  }
});

generateCardsBtn.addEventListener("click", async () => {
  try {
    const data = await adminRequest("api/admin/cards/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        count: Number(cardBatchCountInput.value),
        prefix: cardBatchPrefixInput.value.trim(),
        codeLength: Number(cardBatchLengthInput.value)
      })
    });
    lastGeneratedCodes = data.createdCodes || [];
    cardBatchOutput.textContent = lastGeneratedCodes.join("\n");
    await loadConfig();
    showToast(`已生成 ${lastGeneratedCodes.length} 张卡密`);
  } catch (error) {
    showToast(error.message);
  }
});

exportGeneratedCardsBtn.addEventListener("click", () => {
  if (!lastGeneratedCodes.length) {
    showToast("当前没有可导出的本次生成卡密");
    return;
  }

  downloadText(`provider-order-lab-cards-${Date.now()}.txt`, `${lastGeneratedCodes.join("\n")}\n`);
  showToast("本次生成卡密已导出");
});

exportUnusedCardsBtn.addEventListener("click", () => {
  const unusedCodes = (config?.cards || [])
    .filter((card) => card.status === "unused")
    .map((card) => card.code);

  if (!unusedCodes.length) {
    showToast("当前没有未使用卡密可导出");
    return;
  }

  downloadText(`provider-order-lab-unused-cards-${Date.now()}.txt`, `${unusedCodes.join("\n")}\n`);
  showToast("未使用卡密已导出");
});

lookupCardBtn.addEventListener("click", async () => {
  const code = cardLookupInput.value.trim();
  if (!code) {
    showToast("请先输入卡密");
    return;
  }

  try {
    const query = new URLSearchParams({ code });
    const data = await adminRequest(`api/admin/cards/lookup?${query.toString()}`);
    renderCardLookupResult(data);
    showToast("卡密信息已查询");
  } catch (error) {
    renderCardLookupResult(null);
    cardLookupResult.classList.add("muted");
    cardLookupResult.textContent = error.message;
    showToast(error.message);
  }
});

deleteLookupCardBtn.addEventListener("click", async () => {
  const code = lookupCardCode || cardLookupInput.value.trim();
  if (!code) {
    showToast("请先查询要删除的卡密");
    return;
  }

  if (!globalThis.confirm(`确认删除卡密 ${code} ?`)) {
    return;
  }

  try {
    await adminRequest("api/admin/cards", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code })
    });
    cardLookupInput.value = "";
    renderCardLookupResult(null);
    await loadConfig();
    showToast("卡密已删除");
  } catch (error) {
    showToast(error.message);
  }
});

createCountryBtn.addEventListener("click", async () => {
  try {
    await adminRequest("api/admin/countries", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        code: newCountryCodeInput.value.trim(),
        name: newCountryNameInput.value.trim(),
        providerCountryCode: newProviderCountryCodeInput.value.trim(),
        enabled: newCountryEnabledInput.checked
      })
    });

    newCountryCodeInput.value = "";
    newCountryNameInput.value = "";
    newProviderCountryCodeInput.value = "";
    newCountryEnabledInput.checked = true;
    await loadConfig();
    await loadProviderCountries();
    await loadCountryPrices();
    showToast("国家已新增");
  } catch (error) {
    showToast(error.message);
  }
});

refreshCountryPricesBtn.addEventListener("click", async () => {
  try {
    await loadCountryPrices();
    showToast("实时最低价已刷新");
  } catch (error) {
    showToast(error.message);
  }
});

(async function init() {
  setCollapsibleState(toggleCountriesBtn, countriesSectionBody, false, {
    expand: "展开国家代码",
    collapse: "收起国家代码"
  });
  setCollapsibleState(toggleActiveCardsBtn, activeCardsBody, false, {
    expand: "展开进行中的卡密",
    collapse: "收起进行中的卡密"
  });
  setCollapsibleState(toggleUnusedCardsBtn, unusedCardsBody, false, {
    expand: "展开未使用卡密",
    collapse: "收起未使用卡密"
  });
  setCollapsibleState(toggleUsedCardsBtn, usedCardsBody, false, {
    expand: "展开已使用卡密",
    collapse: "收起已使用卡密"
  });
  setCollapsibleState(toggleOrdersBtn, ordersSectionBody, false, {
    expand: "展开订单记录",
    collapse: "收起订单记录"
  });
  setCollapsibleState(toggleLogsBtn, logsSectionBody, false, {
    expand: "展开同步日志",
    collapse: "收起同步日志"
  });
  setAuthenticated(false);
})();
