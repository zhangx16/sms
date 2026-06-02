const accessForm = document.querySelector("#accessForm");
const accessCodeInput = document.querySelector("#accessCodeInput");
const accessHint = document.querySelector("#accessHint");
const workspacePanel = document.querySelector("#workspacePanel");
const catalogMeta = document.querySelector("#catalogMeta");
const liveStateBadge = document.querySelector("#liveStateBadge");
const syncHint = document.querySelector("#syncHint");
const orderForm = document.querySelector("#orderForm");
const countryPickerGrid = document.querySelector("#countryPickerGrid");
const countrySelect = document.querySelector("#countrySelect");
const orderSubmitBtn = document.querySelector("#orderSubmitBtn");
const statusValue = document.querySelector("#statusValue");
const countryValue = document.querySelector("#countryValue");
const numberValue = document.querySelector("#numberValue");
const numberHint = document.querySelector("#numberHint");
const codeValue = document.querySelector("#codeValue");
const remoteValue = document.querySelector("#remoteValue");
const resultNote = document.querySelector("#resultNote");
const refreshOrderBtn = document.querySelector("#refreshOrderBtn");
const copyNumberBtn = document.querySelector("#copyNumberBtn");
const copyCodeBtn = document.querySelector("#copyCodeBtn");
const orderSteps = document.querySelector("#orderSteps");
const timeline = document.querySelector("#timeline");
const toast = document.querySelector("#toast");

let accessToken = localStorage.getItem("provider-order-lab-access-token") || "";
let catalog = null;
let activeOrderId = null;
let orderPollTimer = null;
let retryCountdownTimer = null;
let toastTimer = null;

const countryDialingCodes = {
  AT: "43",
  AU: "61",
  BR: "55",
  CL: "56",
  CO: "57",
  DE: "49",
  EE: "372",
  ID: "62",
  PT: "351",
  TH: "66"
};

const orderStepSequence = [
  { key: "created", label: "已创建" },
  { key: "submitted", label: "已提交" },
  { key: "waiting_result", label: "等验证码" },
  { key: "fulfilled", label: "已完成" }
];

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

function formatStatus(status) {
  return {
    created: "已创建",
    submitted: "已提交",
    waiting_result: "等待验证码",
    fulfilled: "已完成",
    timeout_refunded: "超时已退款",
    cancelled: "已取消",
    sync_failed: "同步失败"
  }[status] || status || "-";
}

function formatRemoteStatus(status) {
  return {
    queued: "排队中",
    accepted: "已受理",
    completed: "已完成",
    timed_out: "已超时",
    cancelled: "已取消"
  }[status] || status || "-";
}

function statusToStepIndex(status) {
  return {
    created: 0,
    submitted: 1,
    waiting_result: 2,
    fulfilled: 3
  }[status] ?? -1;
}

function getCountryByCode(code) {
  return catalog?.countries?.find((item) => item.code === code) || null;
}

function getFlagEmoji(countryCode) {
  const normalized = String(countryCode || "").trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(normalized)) {
    return "";
  }

  return String.fromCodePoint(...normalized.split("").map((char) => 127397 + char.charCodeAt(0)));
}

function formatCountryLabel(countryCode) {
  const country = getCountryByCode(countryCode);
  const flag = getFlagEmoji(countryCode);
  const name = country?.name || countryCode || "-";
  return flag ? `${flag} ${name}` : name;
}

function formatCountryOption(country) {
  const flag = getFlagEmoji(country.code);
  return flag ? `${flag} ${country.name} (${country.code})` : `${country.name} (${country.code})`;
}

function formatPhoneNumber(number, countryCode) {
  const raw = String(number || "").trim();
  if (!raw) {
    return "-";
  }

  const dialingCode = countryDialingCodes[String(countryCode || "").toUpperCase()];
  if (!raw.startsWith("+") || !dialingCode) {
    return raw;
  }

  const digits = raw.slice(1);
  if (!digits.startsWith(dialingCode)) {
    return raw;
  }

  const localNumber = digits.slice(dialingCode.length);
  return localNumber ? `+${dialingCode} ${localNumber}` : raw;
}

function formatCountdown(seconds) {
  const total = Math.max(0, Number(seconds || 0));
  const minutes = String(Math.floor(total / 60)).padStart(2, "0");
  const secs = String(total % 60).padStart(2, "0");
  return `${minutes}:${secs}`;
}

async function copyText(value, successMessage) {
  const text = String(value || "").trim();
  if (!text || text === "-") {
    showToast("当前没有可复制内容");
    return;
  }

  try {
    await navigator.clipboard.writeText(text);
    showToast(successMessage);
  } catch (error) {
    showToast("复制失败");
  }
}

async function requestJson(url, options = {}) {
  const headers = {
    ...(options.headers || {})
  };

  if (accessToken) {
    headers["x-access-token"] = accessToken;
  }

  const response = await fetch(url, {
    ...options,
    headers
  });
  const data = await response.json();

  if (!response.ok) {
    throw new Error(data?.error || "Request failed");
  }

  return data;
}

function resetOrderView() {
  if (orderPollTimer) {
    clearInterval(orderPollTimer);
    orderPollTimer = null;
  }
  if (retryCountdownTimer) {
    clearInterval(retryCountdownTimer);
    retryCountdownTimer = null;
  }
  activeOrderId = null;
  statusValue.textContent = "-";
  countryValue.textContent = "-";
  numberValue.textContent = "-";
  if (numberHint) {
    numberHint.textContent = "获取号码后会在区号和号码之间自动加空格；填写时不用加区号，只填后半段号码即可。";
  }
  codeValue.textContent = "-";
  remoteValue.textContent = "-";
  resultNote.textContent = "还没有活动订单。";
  orderSteps.innerHTML = "";
  liveStateBadge.textContent = "未开始";
  liveStateBadge.dataset.state = "idle";
  syncHint.textContent = "等待创建订单后开始同步。";
  timeline.innerHTML = "";
}

function setOrderFormLocked(locked, buttonLabel = locked ? "本卡已使用" : "获取号码") {
  countrySelect.disabled = locked;
  orderSubmitBtn.disabled = locked;
  orderSubmitBtn.textContent = buttonLabel;

  for (const button of countryPickerGrid.querySelectorAll(".country-option-card")) {
    button.disabled = locked;
  }
}

function applyRetryState(order) {
  if (retryCountdownTimer) {
    clearInterval(retryCountdownTimer);
    retryCountdownTimer = null;
  }

  const retryState = order?.retryState;
  const autoCancelAt = order?.supplierState?.expiresAt;
  const autoCancelHint = autoCancelAt
    ? `旧号码会在 ${new Date(autoCancelAt).toLocaleTimeString("zh-CN", { hour12: false })} 自动释放。`
    : "旧号码会在 10 分钟后自动释放。";

  if (!retryState || order?.status === "fulfilled") {
    setOrderFormLocked(true, "本卡已完成");
    syncHint.textContent = autoCancelAt
      ? `验证码完成，订单结束于 ${new Date(order.updatedAt).toLocaleTimeString("zh-CN", { hour12: false })}`
      : syncHint.textContent;
    return;
  }

  if (retryState.canRetry) {
    setOrderFormLocked(false, "5分钟未到码，重新获取号码");
    liveStateBadge.textContent = "可再次取号";
    liveStateBadge.dataset.state = "live";
    syncHint.textContent = `5 分钟内未获取到验证码，可再次获取一个号码；重取时后台会同步释放旧号码。${autoCancelHint}`;
    return;
  }

  const retryAvailableAt = retryState.retryAvailableAt ? new Date(retryState.retryAvailableAt).getTime() : 0;
  const tick = () => {
    const remainingSec = retryAvailableAt ? Math.max(0, Math.ceil((retryAvailableAt - Date.now()) / 1000)) : 0;
    setOrderFormLocked(true, `${formatCountdown(remainingSec)} 后可再取号`);
    syncHint.textContent = `若 5 分钟仍未收到验证码，可再取一次号码；若不重取，旧号码到 10 分钟自动释放。${autoCancelHint}`;

    if (remainingSec <= 0) {
      clearInterval(retryCountdownTimer);
      retryCountdownTimer = null;
      setOrderFormLocked(false, "5分钟未到码，重新获取号码");
      liveStateBadge.textContent = "可再次取号";
      liveStateBadge.dataset.state = "live";
      syncHint.textContent = `现在可以再次获取一个号码；重取时后台会同步释放旧号码。${autoCancelHint}`;
    }
  };

  tick();
  retryCountdownTimer = setInterval(tick, 1000);
}

function renderOrderSteps(order) {
  const currentIndex = statusToStepIndex(order?.status);
  const extraTerminal =
    order && !["created", "submitted", "waiting_result", "fulfilled"].includes(order.status)
      ? { key: order.status, label: formatStatus(order.status) }
      : null;
  const steps = extraTerminal ? [...orderStepSequence, extraTerminal] : orderStepSequence;

  orderSteps.innerHTML = steps
    .map((step, index) => {
      const state =
        step.key === order?.status
          ? "current"
          : currentIndex >= index && currentIndex !== -1
            ? "done"
            : extraTerminal && step.key === extraTerminal.key
              ? "current"
              : "pending";

      return `
        <div class="step-chip" data-state="${state}">
          <span class="step-dot"></span>
          <strong>${step.label}</strong>
        </div>
      `;
    })
    .join("");
}

function renderCountryCards() {
  countryPickerGrid.innerHTML = "";
  const enabledCountries = catalog?.countries?.filter((item) => item.enabled) || [];

  for (const country of enabledCountries) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "country-option-card";
    button.dataset.code = country.code;
    if (country.code === countrySelect.value) {
      button.dataset.active = "true";
    }
    button.innerHTML = `
      <span class="country-card-flag">${getFlagEmoji(country.code) || "•"}</span>
      <span class="country-card-name">${country.name}</span>
      <span class="country-card-meta">${country.code} · 预计 ${country.leadTimeSec || 12}s</span>
    `;
    button.addEventListener("click", () => {
      if (button.disabled) {
        return;
      }
      countrySelect.value = country.code;
      updateCatalogMeta();
      renderCountryCards();
    });
    countryPickerGrid.appendChild(button);
  }
}

function updateCatalogMeta() {
  const enabledCountries = catalog?.countries?.filter((item) => item.enabled) || [];
  const selected = getCountryByCode(countrySelect.value);
  const selectedLabel = selected ? `当前选择 ${formatCountryLabel(selected.code)}` : "请选择国家";
  catalogMeta.textContent = `${selectedLabel}，共 ${enabledCountries.length} 个可选国家。`;
}

function renderCatalog() {
  if (!catalog) {
    return;
  }

  countrySelect.innerHTML = "";

  for (const country of catalog.countries.filter((item) => item.enabled)) {
    const option = document.createElement("option");
    option.value = country.code;
    option.textContent = formatCountryOption(country);
    countrySelect.appendChild(option);
  }

  if (catalog.countries.some((item) => item.enabled) && !countrySelect.value) {
    countrySelect.value = catalog.countries.find((item) => item.enabled).code;
  }

  updateCatalogMeta();
  renderCountryCards();
  setOrderFormLocked(false);
}

function renderOrder(order) {
  statusValue.textContent = formatStatus(order.status);
  countryValue.textContent = formatCountryLabel(order.countryCode);
  numberValue.textContent = formatPhoneNumber(order.supplierState?.assignedNumber, order.countryCode);
  if (numberHint) {
    numberHint.textContent = order.supplierState?.assignedNumber
      ? "填写号码时不用加区号，直接填写空格后面的号码部分即可。"
      : "获取号码后会在区号和号码之间自动加空格；填写时不用加区号，只填后半段号码即可。";
  }
  codeValue.textContent = order.resultPayload?.verificationCode || "-";
  remoteValue.textContent = formatRemoteStatus(order.supplierState?.remoteStatus);
  renderOrderSteps(order);
  resultNote.textContent =
    order.failureReason ||
    `订单已创建于 ${new Date(order.createdAt).toLocaleString("zh-CN", { hour12: false })}`;
  applyRetryState(order);

  timeline.innerHTML = (order.timeline || [])
    .map(
      (item) => `
        <div class="timeline-row">
          <span>${formatStatus(item.status)}</span>
          <strong>${item.note}</strong>
          <span>${new Date(item.at).toLocaleString("zh-CN", { hour12: false })}</span>
        </div>
      `
    )
    .join("");
}

async function loadCatalog() {
  catalog = await requestJson("api/catalog");
  renderCatalog();
}

async function openSession(accessCode) {
  const response = await fetch("api/session/open", {
    method: "POST",
    headers: {
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ accessCode })
  });
  const data = await response.json();

  if (!response.ok) {
    throw new Error(data?.error || "access denied");
  }

  accessToken = data.token;
  localStorage.setItem("provider-order-lab-access-token", accessToken);
}

async function watchOrder(orderId) {
  activeOrderId = orderId;
  liveStateBadge.textContent = "自动同步中";
  liveStateBadge.dataset.state = "live";
  syncHint.textContent = "系统会定时拉取最新验证码状态。";

  if (orderPollTimer) {
    clearInterval(orderPollTimer);
  }

  async function pullOrder() {
    return refreshCurrentOrder({ silent: true });
  }

  await pullOrder();
  orderPollTimer = setInterval(pullOrder, 2500);
}

async function refreshCurrentOrder(options = {}) {
  if (!activeOrderId) {
    if (!options.silent) {
      showToast("当前没有订单");
    }
    return null;
  }

  try {
    const order = await requestJson(`api/orders/${activeOrderId}`);
    renderOrder(order);

    if (["fulfilled", "timeout_refunded", "cancelled"].includes(order.status)) {
      clearInterval(orderPollTimer);
      orderPollTimer = null;
      if (order.retryState?.canRetry && order.status !== "fulfilled") {
        liveStateBadge.textContent = "可再次取号";
        liveStateBadge.dataset.state = "live";
      } else {
        liveStateBadge.textContent = "已到终态";
        liveStateBadge.dataset.state = "done";
      }
      if (order.status === "fulfilled") {
        syncHint.textContent = `最后同步时间 ${new Date(order.updatedAt).toLocaleString("zh-CN", { hour12: false })}`;
      }
    } else {
      if (!order.retryState?.canRetry) {
        liveStateBadge.textContent = "自动同步中";
        liveStateBadge.dataset.state = "live";
      }
    }

    if (!options.silent) {
      showToast("订单状态已刷新");
    }

    return order;
  } catch (error) {
    if (!options.silent) {
      showToast(error.message);
    }
    clearInterval(orderPollTimer);
    orderPollTimer = null;
    return null;
  }
}

async function unlockWorkspace(accessCode) {
  await openSession(accessCode);
  await loadCatalog();
  workspacePanel.classList.remove("hidden");
  accessHint.textContent = "卡密验证通过。5 分钟未到码可再取一次号码；重取时后台会释放旧号码，不重取则旧号码 10 分钟自动释放。";
  const orders = await requestJson("api/orders");
  const currentOrder = (orders.orders || [])[0] || null;

  if (currentOrder) {
    activeOrderId = currentOrder.id;
    renderOrder(currentOrder);

    if (["created", "submitted", "waiting_result"].includes(currentOrder.status)) {
      await watchOrder(currentOrder.id);
    }
  } else {
    resetOrderView();
    setOrderFormLocked(false);
  }

  showToast("已进入");
}

accessForm.addEventListener("submit", async (event) => {
  event.preventDefault();

  try {
    await unlockWorkspace(accessCodeInput.value.trim());
  } catch (error) {
    localStorage.removeItem("provider-order-lab-access-token");
    accessToken = "";
    showToast(error.message);
  }
});

orderForm.addEventListener("submit", async (event) => {
  event.preventDefault();

  try {
    const order = await requestJson("api/orders", {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ countryCode: countrySelect.value })
    });

    renderOrder(order);
    showToast("演示订单已创建");
    await watchOrder(order.id);
  } catch (error) {
    showToast(error.message);
  }
});

refreshOrderBtn.addEventListener("click", async () => {
  await refreshCurrentOrder({ silent: false });
});

copyNumberBtn.addEventListener("click", async () => {
  await copyText(numberValue.textContent, "号码已复制");
});

copyCodeBtn.addEventListener("click", async () => {
  await copyText(codeValue.textContent, "验证码已复制");
});

(async function init() {
  if (!accessToken) {
    resetOrderView();
    setOrderFormLocked(false);
    return;
  }

  try {
    await loadCatalog();
    workspacePanel.classList.remove("hidden");
    accessHint.textContent = "已从本地会话恢复。5 分钟未到码可再取一次号码；重取时后台会释放旧号码，不重取则旧号码 10 分钟自动释放。";
    const orders = await requestJson("api/orders");
    const currentOrder = (orders.orders || [])[0] || null;

    if (currentOrder) {
      activeOrderId = currentOrder.id;
      renderOrder(currentOrder);

      if (["created", "submitted", "waiting_result"].includes(currentOrder.status)) {
        await watchOrder(currentOrder.id);
      }
    } else {
      resetOrderView();
      setOrderFormLocked(false);
    }
  } catch (error) {
    localStorage.removeItem("provider-order-lab-access-token");
    accessToken = "";
    resetOrderView();
    setOrderFormLocked(false);
  }
})();
