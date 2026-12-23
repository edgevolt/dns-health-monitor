const API = "https://api.getstat.dev/country-codes";
const REFRESH_MS = 5 * 60 * 1000;
const STALE_MINUTES = 130;
const RECENT = 20;

const KINDS = {
  "name servers": "Name servers changed",
  addresses: "Server addresses changed",
  dnssec: "DNSSEC keys changed",
};
const RULES = {
  "full replacement": "Full replacement: every name server was replaced at once, and none of the old addresses are still in use.",
  "quick reversal": "Quick reversal: the change was undone within 7 days.",
};
// Browsers would show .su as Russia.
const NAMES = { su: "Soviet Union (former)" };

const status = document.querySelector("#status");
const view = document.querySelector("#view");
const regions = new Intl.DisplayNames(["en"], { type: "region", fallback: "none" });
let data;

function element(tag, content, className) {
  const node = document.createElement(tag);
  node.append(...[content ?? []].flat());
  if (className) node.className = className;
  return node;
}

function link(text, hash) {
  const a = element("a", text);
  a.href = `#${hash}`;
  return a;
}

function countryName(code) {
  return NAMES[code] ?? regions.of(code.toUpperCase()) ?? "";
}

function title(code) {
  const name = countryName(code);
  return name ? `.${code} (${name})` : `.${code}`;
}

function time(value) {
  const node = element("time", new Date(value).toLocaleString());
  node.dateTime = value;
  node.title = value;
  return node;
}

function kinds(change) {
  return change.kinds.map((kind) => KINDS[kind] ?? kind).join(", ");
}

function label(change) {
  return element("span", change.label, change.label === "suspicious" ? "suspicious" : "");
}

function changeTable(changes) {
  const table = element("table");
  const head = table.createTHead().insertRow();
  for (const text of ["Found", "Country code", "What changed", "Label"]) {
    const th = element("th", text);
    th.scope = "col";
    head.append(th);
  }
  const body = table.createTBody();
  for (const change of changes) {
    const row = body.insertRow();
    row.insertCell().append(time(change.first_seen));
    row.insertCell().append(link(title(change.country_code), change.country_code));
    row.insertCell().append(link(kinds(change), change.id));
    row.insertCell().append(label(change));
  }
  const scroll = element("div", table, "scroll");
  scroll.tabIndex = 0;
  scroll.setAttribute("role", "region");
  scroll.setAttribute("aria-label", "Changes");
  return scroll;
}

function records(state, other) {
  const servers = Object.entries(state.servers).map(([host, addresses]) => {
    const same = other && JSON.stringify(other.servers[host]) === JSON.stringify(addresses);
    return element("li", `${host}: ${addresses.join(", ") || "no address listed"}`, other && !same ? "changed" : "");
  });
  const keys = state.ds.map((key) =>
    element("li", key, other && !other.ds.includes(key) ? "changed" : "")
  );
  return [
    element("p", "Name servers"),
    servers.length ? element("ul", servers) : element("p", "None listed"),
    element("p", "DNSSEC keys (DS records)"),
    keys.length ? element("ul", keys) : element("p", "None, so this country code isn't signed"),
  ];
}

function overview() {
  const suspicious = data.changes.filter((change) => change.label === "suspicious").length;
  const recent = data.changes.slice(0, RECENT);
  const codes = Object.keys(data.country_codes).map((code) =>
    element("li", [link(`.${code}`, code), ` ${countryName(code)}`])
  );
  return [
    element("h2", "Latest changes"),
    ...(recent.length
      ? [
          element("p", `${data.changes.length} recorded so far, ${suspicious} suspicious.`),
          changeTable(recent),
        ]
      : [element("p", "No changes recorded yet. That's normal: most days, nothing changes.")]),
    element("h2", "All country codes"),
    element("ul", codes, "codes"),
  ];
}

function country(code) {
  const changes = data.changes.filter((change) => change.country_code === code);
  const state = data.country_codes[code];
  return [
    element("p", link("← All country codes", "")),
    element("h2", title(code)),
    ...(state
      ? [element("div", element("div", records(state)), "compare")]
      : [element("p", "This country code is no longer in the root zone.")]),
    element("h2", "Changes"),
    changes.length ? changeTable(changes) : element("p", "No changes recorded yet."),
  ];
}

function event(change) {
  const related = change.reverses ?? change.reversed_by;
  return [
    element("p", link("← All country codes", "")),
    element("h2", `.${change.country_code}: ${kinds(change)}`),
    element("p", [
      "Country code: ",
      link(title(change.country_code), change.country_code),
    ]),
    element("p", ["Label: ", label(change)]),
    ...change.rules.map((rule) => element("p", RULES[rule] ?? rule)),
    ...(related
      ? [element("p", link(change.reverses ? "See the change this one undid" : "See the change that undid this one", related))]
      : []),
    element("p", [
      "Changed between ",
      time(change.last_seen_before),
      " and ",
      time(change.first_seen),
      `. Root zone versions ${change.serial_before} and ${change.serial_after}.`,
    ]),
    element(
      "div",
      [
        element("div", [element("h2", "Before"), ...records(change.before, change.after)]),
        element("div", [element("h2", "After"), ...records(change.after, change.before)]),
      ],
      "compare"
    ),
    element("p", "Bold entries are the ones that differ.", "legend"),
  ];
}

function show() {
  if (!data) return;
  const id = location.hash.slice(1);
  if (id === "about" && view.hasChildNodes()) return;
  const change = data.changes.find((item) => item.id === id);
  let content;
  let name = "";
  if (change) {
    content = event(change);
    name = `.${change.country_code} change`;
  } else if (Object.hasOwn(data.country_codes, id) || data.changes.some((item) => item.country_code === id)) {
    content = country(id);
    name = `.${id}`;
  } else {
    content = overview();
    if (id && id !== "about") content.unshift(element("p", `Nothing was found for "${id}".`, "problem"));
  }
  document.title = name ? `${name} · Country-code DNS log` : "Country-code DNS log";
  view.replaceChildren(...content);
}

function showStatus() {
  const checked = new Date(data.checked_at);
  const minutes = Math.max(0, Math.round((Date.now() - checked) / 60000));
  const stale = minutes > STALE_MINUTES;
  status.className = stale ? "problem" : "";
  status.textContent =
    `${Object.keys(data.country_codes).length} country codes, checked every hour. Last check ${minutes} min ago, ${checked.toLocaleString()}.` +
    (stale ? " The checks may have stopped." : "");
}

async function load() {
  try {
    const response = await fetch(API);
    if (!response.ok) throw new Error(`The API answered ${response.status}`);
    const latest = await response.json();
    if (!latest.country_codes) throw new Error("No records yet");
    latest.changes.reverse();
    const updated = latest.checked_at !== data?.checked_at;
    data = latest;
    showStatus();
    if (updated) show();
  } catch (error) {
    console.error(error);
    status.className = "problem";
    status.textContent = "The latest records couldn't be loaded. Trying again in 5 minutes.";
  }
}

addEventListener("hashchange", () => {
  show();
  if (location.hash !== "#about") scrollTo(0, 0);
});
load();
setInterval(load, REFRESH_MS);
