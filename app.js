"use strict";

/*
 * BlockControl dashboard.
 * The API URL will be configured after Tailscale Serve is enabled.
 */
const CONFIG = {
  apiBase: "https://minecraft-server.tail554370.ts.net",
  refreshInterval: 3000,
  consoleLines: 100
};

const state = {
  connected: false,
  adminToken: null,
  selectedServer: "proxy",
  refreshing: false
};

const $ = (id) => document.getElementById(id);

function setConnection(connected, message) {
  state.connected = connected;

  $("connection-dot").className = `status-dot ${connected ? "online" : "offline"}`;
  $("network-dot").className = `status-dot ${connected ? "online" : "offline"}`;
  $("console-dot").className = `status-dot ${connected ? "online" : "offline"}`;

  $("connection-label").textContent = connected ? "API connected" : "API disconnected";
  $("network-label").textContent = message || (connected ? "Network online" : "Waiting for API");
}

function toast(message) {
  const element = $("toast");
  element.textContent = message;
  element.classList.add("show");

  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => element.classList.remove("show"), 3000);
}

async function apiRequest(path, options = {}) {
  if (!CONFIG.apiBase) {
    throw new Error("API address has not been configured yet.");
  }

  const headers = {
    "Content-Type": "application/json",
    ...options.headers
  };

  if (state.adminToken) {
    headers.Authorization = `Bearer ${state.adminToken}`;
  }

  const response = await fetch(`${CONFIG.apiBase}${path}`, {
    ...options,
    headers,
    credentials: "omit",
    cache: "no-store"
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(data.detail || data.error || `API error (${response.status})`);
  }

  return data;
}

function updateServer(server, info) {
  const status = $(`status-${server}`);
  if (!status) return;

  const online = Boolean(info.online);
  status.className = `status-pill ${online ? "online" : "offline"}`;
  status.textContent = online ? "Online" : "Offline";
}

function updateMetric(name, value, suffix, percent) {
  const valueElement = $(`${name}-value`);
  const bar = $(`${name}-bar`);

  if (valueElement) {
    valueElement.innerHTML = `${value ?? "--"}<small>${suffix}</small>`;
  }

  if (bar) {
    const safePercent = Math.max(0, Math.min(100, Number(percent) || 0));
    bar.style.width = `${safePercent}%`;
  }
}

function updateMetrics(metrics) {
  const cpu = metrics.cpu || {};
  const memory = metrics.memory || {};
  const disk = metrics.disk || {};
  const temperature = metrics.temperature || {};

  const cpuPercent = cpu.percent ?? metrics.cpu_percent;
  const ramPercent = memory.percent ?? metrics.memory_percent;
  const diskPercent = disk.percent ?? metrics.disk_percent;

  updateMetric("cpu", cpuPercent ?? "--", "%", cpuPercent);
  updateMetric(
    "ram",
    memory.used_gb != null ? Number(memory.used_gb).toFixed(1) : "--",
    " GB",
    ramPercent
  );
  updateMetric("disk", diskPercent ?? "--", "%", diskPercent);

  $("cpu-caption").textContent = cpu.cores ? `${cpu.cores} logical CPU cores` : "Processor usage";
  $("ram-caption").textContent =
    memory.total_gb != null ? `${Number(memory.total_gb).toFixed(1)} GB total` : "Memory usage";
  $("disk-caption").textContent =
    disk.used_gb != null && disk.total_gb != null
      ? `${disk.used_gb} GB / ${disk.total_gb} GB`
      : "Disk usage";

  const temp = temperature.celsius ?? metrics.temperature_celsius;
  $("temp-value").innerHTML =
    `${temp != null ? temp : "--"}<small>°C</small>`;
}

async function refreshStatus() {
  const data = await apiRequest("/api/status");

  const servers = data.servers || {};
  for (const name of ["proxy", "modded", "amelie"]) {
    if (servers[name]) updateServer(name, servers[name]);
  }

  if (data.metrics) updateMetrics(data.metrics);

  $("last-updated").textContent = `Updated ${new Date().toLocaleTimeString()}`;
  setConnection(true, "Network online");
}

async function refreshConsole() {
  const server = state.selectedServer;
  const data = await apiRequest(
    `/api/console/${encodeURIComponent(server)}?lines=${CONFIG.consoleLines}`
  );

  const output = $("console-output");
  output.textContent = Array.isArray(data.lines)
    ? data.lines.join("\n")
    : (data.output || "No console output available.");

  output.scrollTop = output.scrollHeight;
  $("console-title").textContent = {
    proxy: "Velocity Proxy",
    modded: "Modded Server",
    amelie: "Amelie"
  }[server];
}

async function refreshAll() {
  if (state.refreshing) return;
  state.refreshing = true;

  try {
    await refreshStatus();
    await refreshConsole();
  } catch (error) {
    setConnection(false, "API unavailable");
    $("last-updated").textContent = "Connection failed";
    $("console-output").textContent = error.message;
  } finally {
    state.refreshing = false;
  }
}

$("refresh-button").addEventListener("click", refreshAll);
$("console-refresh").addEventListener("click", refreshConsole);

$("console-server").addEventListener("change", async (event) => {
  state.selectedServer = event.target.value;

  try {
    await refreshConsole();
  } catch (error) {
    $("console-output").textContent = error.message;
  }
});

$("command-form").addEventListener("submit", async (event) => {
  event.preventDefault();

  const input = $("command-input");
  const command = input.value.trim();

  if (!command) return;

  try {
    const result = await apiRequest(
      `/api/command/${encodeURIComponent(state.selectedServer)}`,
      {
        method: "POST",
        body: JSON.stringify({ command })
      }
    );

    input.value = "";
    toast(result.message || "Command submitted");
    await refreshConsole();
  } catch (error) {
    toast(error.message);
  }
});

$("login-button").addEventListener("click", () => {
  $("login-message").textContent = "";
  $("login-dialog").showModal();
});

$("login-form").addEventListener("submit", async (event) => {
  event.preventDefault();

  const password = $("admin-password").value;
  const button = $("login-submit");

  button.disabled = true;

  try {
    const result = await apiRequest("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ password })
    });

    state.adminToken = result.token;
    $("admin-password").value = "";
    $("login-dialog").close();
    $("login-button").textContent = "Administrator";
    toast("Administrator authenticated");
  } catch (error) {
    $("login-message").textContent = error.message;
  } finally {
    button.disabled = false;
  }
});

/*
 * Intentionally no server-control action listeners yet.
 * They will be connected only after backend authorization is implemented.
 */
document.querySelectorAll("[data-action]").forEach((button) => {
  button.disabled = true;
  button.title = "Server controls are not enabled yet.";
});

setConnection(false, "Waiting for API");
refreshAll();
setInterval(refreshAll, CONFIG.refreshInterval);
