const API = "https://api.getstat.dev/dns-health";
const REFRESH_MS = 5 * 60 * 1000;
const STALE_MINUTES = 45;

const table = document.querySelector("table");
const status = document.querySelector("#status");

function symbol(ms) {
  if (ms === null) return "X";
  if (ms < 20) return ".";
  if (ms < 50) return "+";
  if (ms < 100) return "*";
  return "!";
}

function cell(row, text, className) {
  const td = row.insertCell();
  td.textContent = text;
  if (className) td.className = className;
}

function milliseconds(value) {
  return value === null ? "-" : `${value} ms`;
}

function show(data) {
  const groups = document.createDocumentFragment();
  let category;
  let body;
  for (const server of data.servers) {
    if (server.category !== category) {
      category = server.category;
      body = document.createElement("tbody");
      const heading = document.createElement("th");
      heading.colSpan = 9;
      heading.scope = "rowgroup";
      heading.textContent = category;
      body.insertRow().append(heading);
      groups.append(body);
    }
    const row = body.insertRow();
    cell(row, server.provider);
    cell(row, server.nameserver);
    cell(row, server.ip);
    cell(row, server.state, server.state === "DOWN" ? "down" : "");
    cell(row, milliseconds(server.latest_ms), "n");
    cell(row, milliseconds(server.min_ms), "n");
    cell(row, milliseconds(server.avg_ms), "n");
    cell(row, milliseconds(server.max_ms), "n");
    cell(row, server.trend.map(symbol).join("").padStart(10), "trend");
  }
  table.querySelectorAll("tbody").forEach((old) => old.remove());
  table.append(groups);
  table.hidden = false;

  const checked = new Date(data.checked_at);
  const minutes = Math.max(0, Math.round((Date.now() - checked) / 60000));
  const up = data.servers.filter((server) => server.state === "UP").length;
  const stale = minutes > STALE_MINUTES;
  status.className = stale ? "problem" : "";
  status.textContent =
    `${up} of ${data.servers.length} servers answered. Checked ${minutes} min ago, ${checked.toLocaleString()}.` +
    (stale ? " The checks may have stopped." : "");
}

async function load() {
  try {
    const response = await fetch(API);
    if (!response.ok) throw new Error(`The API answered ${response.status}`);
    const data = await response.json();
    if (!data.servers.length) throw new Error("No results yet");
    show(data);
  } catch (error) {
    console.error(error);
    status.className = "problem";
    status.textContent = "The latest results couldn't be loaded. Trying again in 5 minutes.";
  }
}

load();
setInterval(load, REFRESH_MS);
