const statusDot = document.getElementById("statusDot");
const statusText = document.getElementById("statusText");
const errorBanner = document.getElementById("errorBanner");
const enabledToggle = document.getElementById("enabledToggle");
const scriptingToggle = document.getElementById("scriptingToggle");
const portInput = document.getElementById("portInput");
const tokenInput = document.getElementById("tokenInput");
const toggleTokenBtn = document.getElementById("toggleTokenBtn");
const saveBtn = document.getElementById("saveBtn");
const reconnectBtn = document.getElementById("reconnectBtn");
const clearLogsBtn = document.getElementById("clearLogsBtn");
const logList = document.getElementById("logList");

const STATUS_LABELS = {
  connected: "Połączono z Antigravity MCP",
  connecting: "Łączenie z serwerem MCP...",
  auth_error: "Błąd autoryzacji (zły token)",
  disabled: "Sterowanie wyłączone",
  disconnected: "Rozłączono",
};

function renderStatus(state, lastError) {
  statusDot.className = `logo-dot ${state}`;
  statusText.textContent = STATUS_LABELS[state] || state;
  if (lastError && state !== "connected" && state !== "disabled") {
    errorBanner.textContent = lastError;
    errorBanner.classList.remove("hidden");
  } else {
    errorBanner.classList.add("hidden");
  }
}

function renderLogs(logs) {
  logList.innerHTML = "";
  if (!logs || logs.length === 0) {
    const li = document.createElement("li");
    li.className = "log-empty";
    li.textContent = "Brak zarejestrowanych poleceń.";
    logList.appendChild(li);
    return;
  }

  for (const item of logs) {
    const li = document.createElement("li");
    li.className = `log-item ${item.ok ? "" : "err"}`;

    const time = item.ts ? new Date(item.ts).toLocaleTimeString("pl-PL") : "";
    const top = document.createElement("div");
    top.className = "log-top";
    top.innerHTML = `<span>${escapeHtml(item.action)}</span><span class="log-time">${escapeHtml(time)}</span>`;

    const summary = document.createElement("div");
    summary.className = "log-summary";
    summary.textContent = item.summary || "";

    li.appendChild(top);
    li.appendChild(summary);
    logList.appendChild(li);
  }
}

function escapeHtml(str) {
  return String(str || "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

async function refreshState() {
  const res = await chrome.runtime.sendMessage({ type: "get_state" });
  if (!res) return;
  enabledToggle.checked = Boolean(res.settings.enabled);
  scriptingToggle.checked = Boolean(res.settings.allowScripting);
  portInput.value = res.settings.port || 9229;
  tokenInput.value = res.settings.token || "";
  renderStatus(res.connectionState, res.lastError);
  renderLogs(res.logs);
}

async function saveCurrentSettings() {
  const res = await chrome.runtime.sendMessage({
    type: "save_settings",
    settings: {
      enabled: enabledToggle.checked,
      allowScripting: scriptingToggle.checked,
      port: Number(portInput.value) || 9229,
      token: tokenInput.value.trim(),
    },
  });
  if (res) {
    renderStatus(res.connectionState, res.lastError);
    setTimeout(refreshState, 600);
  }
}

enabledToggle.addEventListener("change", saveCurrentSettings);
saveBtn.addEventListener("click", saveCurrentSettings);

reconnectBtn.addEventListener("click", async () => {
  await chrome.runtime.sendMessage({ type: "reconnect" });
  setTimeout(refreshState, 500);
});

toggleTokenBtn.addEventListener("click", () => {
  tokenInput.type = tokenInput.type === "password" ? "text" : "password";
});

clearLogsBtn.addEventListener("click", async () => {
  await chrome.runtime.sendMessage({ type: "clear_logs" });
  renderLogs([]);
});

refreshState();
