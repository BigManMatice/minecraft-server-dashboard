"use strict";

const CONFIG = {
  apiBase: "https://minecraft-server.tail554370.ts.net",
  refreshInterval: 3000,
  consoleLines: 100,
  tokenKey: "blockcontrol.adminToken"
};

const state = {
  connected: false,
  adminToken: localStorage.getItem(CONFIG.tokenKey),
  selectedServer: "proxy",
  refreshing: false,
  authenticated: false
};

const $ = id => document.getElementById(id);

function setConnection(connected, message) {
  state.connected = connected;

  for (const id of ["connection-dot", "network-dot", "console-dot"]) {
    $(id).className = `status-dot ${connected ? "online" : "offline"}`;
  }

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

function setAdmin(authenticated) {
  state.authenticated = authenticated;
  $("login-button").textContent = authenticated ? "Administrator · Log out" : "Admin login";
  $("login-button").classList.toggle("is-admin", authenticated);
  document.body.classList.toggle("admin-authenticated", authenticated);

  const label = $("admin-status");
  if (label) {
    label.textContent = authenticated ? "ADMIN SESSION ACTIVE" : "READ-ONLY ACCESS";
    label.classList.toggle("active", authenticated);
  }
}

function clearSession() {
  state.adminToken = null;
  localStorage.removeItem(CONFIG.tokenKey);
  setAdmin(false);
}

async function apiRequest(path, options = {}) {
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
    if (response.status === 401 && path !== "/api/auth/login") {
      clearSession();
    }
    throw new Error(data.detail || data.error || `API error (${response.status})`);
  }

  return data;
}

async function validateSession() {
  if (!state.adminToken) {
    setAdmin(false);
    return false;
  }

  try {
    const result = await apiRequest("/api/auth/session");
    setAdmin(Boolean(result.authenticated));
    return state.authenticated;
  } catch {
    clearSession();
    return false;
  }
}

function updateServer(server, info) {
  const status = $(`status-${server}`);
  if (!status) return;

  const online = Boolean(info.online);
  status.className = `status-pill ${online ? "online" : "offline"}`;
  status.textContent = online ? "Online" : "Offline";

  const card = document.querySelector(`[data-server="${server}"]`);
  if (card) card.classList.toggle("server-online", online);
}

function updateMetric(name, value, suffix, percent) {
  const valueElement = $(`${name}-value`);
  const bar = $(`${name}-bar`);

  if (valueElement) {
    valueElement.textContent = value ?? "--";
    const small = document.createElement("small");
    small.textContent = suffix;
    valueElement.appendChild(small);
  }

  if (bar) {
    const safePercent = Math.max(0, Math.min(100, Number(percent) || 0));
    bar.style.width = `${safePercent}%`;
    bar.parentElement?.setAttribute("aria-valuenow", String(safePercent));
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
  updateMetric("ram",
    memory.used_gb != null ? Number(memory.used_gb).toFixed(1) : "--",
    " GB", ramPercent);
  updateMetric("disk", diskPercent ?? "--", "%", diskPercent);

  $("cpu-caption").textContent = cpu.cores
    ? `${cpu.cores} logical CPU cores` : "Processor usage";

  $("ram-caption").textContent = memory.total_gb != null
    ? `${Number(memory.total_gb).toFixed(1)} GB total` : "Memory usage";

  $("disk-caption").textContent =
    disk.used_gb != null && disk.total_gb != null
      ? `${disk.used_gb} GB / ${disk.total_gb} GB`
      : "Disk usage";

  const temp = temperature.celsius ?? metrics.temperature_celsius;
  $("temp-value").textContent = temp ?? "--";
  const degree = document.createElement("small");
  degree.textContent = "°C";
  $("temp-value").appendChild(degree);
}

async function refreshStatus() {
  const data = await apiRequest("/api/status");
  const servers = data.servers || {};

  for (const name of ["proxy", "modded", "amelie"]) {
    if (servers[name]) updateServer(name, servers[name]);
  }

  const online = Object.values(servers).filter(server => server.online).length;
  const total = Object.keys(servers).length;

  const count = $("server-count");
  if (count) count.textContent = `${online}/${total}`;

  const summary = $("server-summary");
  if (summary) summary.textContent = `${online} of ${total} servers online`;

  if (data.metrics) updateMetrics(data.metrics);

  $("last-updated").textContent = `Updated ${new Date().toLocaleTimeString()}`;
  setConnection(true, "Private network connected");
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
$("console-refresh").addEventListener("click", () => {
  refreshConsole().catch(error => toast(error.message));
});

$("console-server").addEventListener("change", async event => {
  state.selectedServer = event.target.value;
  try {
    await refreshConsole();
  } catch (error) {
    $("console-output").textContent = error.message;
  }
});

$("command-form").addEventListener("submit", async event => {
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

$("login-button").addEventListener("click", async () => {
  if (state.authenticated) {
    try {
      await apiRequest("/api/auth/logout", { method: "POST", body: "{}" });
    } catch (error) {
      console.error("Logout request failed:", error);
    }
    clearSession();
    toast("Logged out");
    return;
  }

  $("login-message").textContent = "";
  $("admin-password").value = "";
  $("login-dialog").showModal();
  $("admin-password").focus();
});

$("login-form").addEventListener("submit", async event => {
  event.preventDefault();

  const input = $("admin-password");
  const button = $("login-submit");
  const password = input.value;
  input.value = "";

  button.disabled = true;
  $("login-message").textContent = "Authenticating...";

  try {
    const result = await apiRequest("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ password })
    });

    state.adminToken = result.token;
    localStorage.setItem(CONFIG.tokenKey, result.token);
    setAdmin(true);

    $("login-dialog").close();
    $("login-message").textContent = "";
    toast("Administrator session active");
  } catch (error) {
    $("login-message").textContent = error.message;
  } finally {
    button.disabled = false;
  }
});

$("login-dialog").addEventListener("click", event => {
  if (event.target === $("login-dialog")) {
    $("login-dialog").close();
  }
});

/* Server actions remain disabled until their backend operations are implemented. */
document.querySelectorAll("[data-action]").forEach(button => {
  button.disabled = true;
  button.title = "Server controls are not enabled yet.";
});

async function initialize() {
  setAdmin(false);
  await validateSession();
  await refreshAll();
  setInterval(refreshAll, CONFIG.refreshInterval);
}

setConnection(false, "Connecting to private network");
initialize();
