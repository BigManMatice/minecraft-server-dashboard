"use strict";

const CONFIG = {
  apiBase: "https://minecraft-server.tail554370.ts.net",
  refreshInterval: 3000,
  playerRefreshInterval: 15000,
  consoleLines: 150,
  tokenKey: "blockcontrol.adminToken"
};

const state = {
  connected: false,
  adminToken: localStorage.getItem(CONFIG.tokenKey),
  selectedServer: "proxy",
  refreshing: false,
  refreshingPlayers: false,
  autoScroll: true,
  consoleCleared: false,
  authenticated: false,
  serverOnline: { proxy: null, modded: null, amelie: null },
  operations: {}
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

  updateControlButtons();
  const commandInput = $("command-input");
  const commandHint = $("console-hint");
  if (commandInput) {
    commandInput.placeholder = authenticated
      ? "Enter a Minecraft server command..."
      : "Type list, or sign in for admin commands...";
    commandInput.setAttribute("aria-label", authenticated
      ? "Minecraft server command" : "Read-only list command");
  }
  if (commandHint) {
    commandHint.textContent = authenticated
      ? "Administrator session active. Commands are sent to the selected server console."
      : "The list command is available without login. All other server commands require administrator authentication.";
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
  state.serverOnline[server] = online;
  updateControlButtons();

  status.className = `status-pill ${online ? "online" : "offline"}`;
  status.textContent = online ? "Online" : "Offline";

  const card = document.querySelector(`[data-server="${server}"]`);
  if (card) card.classList.toggle("server-online", online);
}

function renderPlayers(server, info) {
  const element = $(`players-${server}`);
  if (!element) return;

  const count = Number.isFinite(Number(info.count)) ? Number(info.count) : 0;
  const max = info.max == null ? null : Number(info.max);
  const names = Array.isArray(info.players) ? info.players : [];
  const online = Boolean(info.online);
  const countText = !online ? "Server offline"
    : max != null && Number.isFinite(max) ? `${count} / ${max} players`
    : `${count} ${count === 1 ? "player" : "players"} online`;

  element.classList.toggle("offline", !online);
  element.querySelector(".player-count").textContent = countText;
  element.setAttribute("aria-label", `${countText}. Hover or focus to view usernames.`);

  const tooltip = element.querySelector(".player-tooltip");
  tooltip.replaceChildren();
  const heading = document.createElement("span");
  heading.className = "player-tooltip-title";
  heading.textContent = online ? `CONNECTED PLAYERS · ${count}` : "SERVER OFFLINE";
  tooltip.appendChild(heading);

  if (!online || names.length === 0) {
    const empty = document.createElement("span");
    empty.className = "player-tooltip-empty";
    empty.textContent = online ? "No players online" : "Player list unavailable while offline";
    tooltip.appendChild(empty);
    return;
  }

  for (const name of names) {
    const row = document.createElement("span");
    row.className = "player-tooltip-name";
    row.textContent = name;
    tooltip.appendChild(row);
  }
}

async function refreshPlayers() {
  if (state.refreshingPlayers) return;
  state.refreshingPlayers = true;
  try {
    const data = await apiRequest("/api/players");
    const players = data.players || {};
    for (const server of ["proxy", "modded", "amelie"]) {
      if (players[server]) renderPlayers(server, players[server]);
    }
  } catch (error) {
    console.warn("Player list refresh failed:", error.message);
  } finally {
    state.refreshingPlayers = false;
  }
}

function renderConsoleOutput(lines) {
  const output = $("console-output");
  const shouldScroll = state.autoScroll;
  output.replaceChildren();
  for (const line of lines) {
    const span = document.createElement("span");
    span.className = "console-line";
    const text = String(line);
    if (/\b(ERROR|SEVERE|FATAL)\b/i.test(text)) span.classList.add("error");
    else if (/\b(WARN|WARNING)\b/i.test(text)) span.classList.add("warn");
    else if (/\b(DEBUG|TRACE)\b/i.test(text)) span.classList.add("debug");
    else if (/\b(INFO)\b/i.test(text)) span.classList.add("info");
    else if (/^\s*>|\b(issued server command|command)\b/i.test(text)) span.classList.add("command");
    span.textContent = text || " ";
    output.appendChild(span);
  }
  if (shouldScroll) output.scrollTop = output.scrollHeight;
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

  state.operations = data.operations || {};
  for (const name of ["proxy", "modded", "amelie"]) {
    renderOperation(name, state.operations[name] || null);
  }
  updateControlButtons();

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

async function refreshConsole(force = false) {
  if (state.consoleCleared && !force) return;
  const server = state.selectedServer;
  const data = await apiRequest(
    `/api/console/${encodeURIComponent(server)}?lines=${CONFIG.consoleLines}`
  );

  const output = $("console-output");
  const lines = Array.isArray(data.lines)
    ? data.lines
    : String(data.output || "No console output available.").split("\n");
  renderConsoleOutput(lines);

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
  state.consoleCleared = false;
  refreshConsole(true).catch(error => toast(error.message));
});

$("console-autoscroll").addEventListener("click", () => {
  state.autoScroll = !state.autoScroll;
  const button = $("console-autoscroll");
  button.textContent = `Auto-scroll: ${state.autoScroll ? "on" : "off"}`;
  button.setAttribute("aria-pressed", String(state.autoScroll));
  if (state.autoScroll) {
    const output = $("console-output");
    output.scrollTop = output.scrollHeight;
  }
});

$("console-clear").addEventListener("click", () => {
  state.consoleCleared = true;
  $("console-output").replaceChildren();
  const line = document.createElement("span");
  line.className = "console-line debug";
  line.textContent = "Console view cleared. Refresh output to load server history.";
  $("console-output").appendChild(line);
});

$("console-server").addEventListener("change", async event => {
  state.selectedServer = event.target.value;
  state.consoleCleared = false;
  try {
    await refreshConsole();
  } catch (error) {
    $("console-output").textContent = error.message;
  }
});

$("command-form").addEventListener("submit", async event => {
  event.preventDefault();

  const input = $("command-input");
  const command = input.value.trim().replace(/^\//, "");
  if (!command) return;

  if (!state.authenticated && command.toLowerCase() !== "list") {
    toast("Administrator login required for this command.");
    return;
  }

  const submit = $("command-submit");
  submit.disabled = true;
  try {
    const result = await apiRequest(
      `/api/command/${encodeURIComponent(state.selectedServer)}`,
      {
        method: "POST",
        body: JSON.stringify({ command })
      }
    );

    input.value = "";
    state.consoleCleared = false;
    toast(result.message || "Command submitted");
    await refreshConsole(true);
  } catch (error) {
    toast(error.message);
  } finally {
    submit.disabled = false;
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

function renderOperation(server, operation) {
  const element = $(`operation-${server}`);
  if (!element) return;

  if (!operation) {
    element.textContent = "";
    element.className = "operation-status";
    return;
  }

  const action = {
    start: "Starting",
    stop: "Stopping",
    restart: "Restarting"
  }[operation.action] || operation.action;

  if (operation.status === "pending") {
    element.textContent = `${action} · Queued`;
    element.className = "operation-status pending";
  } else if (operation.status === "running") {
    element.textContent = `${action}…`;
    element.className = "operation-status running";
  } else {
    element.textContent = operation.status === "succeeded"
      ? operation.message
      : `Failed: ${operation.message}`;
    element.className = `operation-status ${operation.status}`;
  }
}

function updateControlButtons() {
  document.querySelectorAll("[data-action]").forEach(button => {
    const server = button.dataset.target;
    const action = button.dataset.action;
    const online = state.serverOnline[server];
    const operation = state.operations[server];
    const busy = operation &&
      ["pending", "running"].includes(operation.status);

    const actionAllowed = action === "start"
      ? online === false
      : online === true;

    button.disabled = !state.authenticated || online === null ||
      !actionAllowed || Boolean(busy);

    button.title = !state.authenticated
      ? "Administrator login required."
      : online === null
        ? "Waiting for server status."
        : busy
          ? "An operation is already in progress."
          : !actionAllowed
            ? action === "start"
              ? "Server is already online."
              : "Server is offline."
            : "";
  });
}

function initializeControls() {
  document.querySelectorAll(".server-card[data-server]").forEach(card => {
    const server = card.dataset.server;
    const actions = card.querySelector(".server-actions");
    if (!actions) return;

    const start = document.createElement("button");
    start.className = "small-button";
    start.dataset.action = "start";
    start.dataset.target = server;
    start.textContent = "Start";
    actions.prepend(start);

    const status = document.createElement("div");
    status.id = `operation-${server}`;
    status.className = "operation-status";
    status.setAttribute("aria-live", "polite");
    actions.insertAdjacentElement("afterend", status);
  });

  document.querySelectorAll("[data-action]").forEach(button => {
    button.addEventListener("click", async () => {
      const action = button.dataset.action;
      const server = button.dataset.target;

      if (!state.authenticated || !state.adminToken) {
        toast("Administrator login required.");
        return;
      }

      if (action === "stop" || action === "restart") {
        const name = {
          proxy: "Velocity Proxy",
          modded: "Modded Server",
          amelie: "Amelie"
        }[server];

        const confirmed = window.confirm(
          `${action === "stop" ? "Stop" : "Restart"} ${name}?\n\n` +
          (action === "stop"
            ? "Players may be disconnected."
            : "Players will be disconnected while the server restarts.")
        );

        if (!confirmed) return;
      }

      button.disabled = true;

      try {
        const result = await apiRequest(
          `/api/control/${encodeURIComponent(server)}/${encodeURIComponent(action)}`,
          {
            method: "POST",
            body: "{}"
          }
        );

        if (result.operation) {
          state.operations[server] = result.operation;
          renderOperation(server, result.operation);
        }

        updateControlButtons();
        toast(`${action[0].toUpperCase()}${action.slice(1)} request accepted.`);
        await refreshStatus();
      } catch (error) {
        toast(error.message);
        updateControlButtons();
      }
    });
  });

  updateControlButtons();
}

async function initialize() {
  initializeControls();
  setAdmin(false);
  await validateSession();
  await refreshAll();
  await refreshPlayers();
  setInterval(refreshAll, CONFIG.refreshInterval);
  setInterval(refreshPlayers, CONFIG.playerRefreshInterval);
}

setConnection(false, "Connecting to private network");
initialize();
