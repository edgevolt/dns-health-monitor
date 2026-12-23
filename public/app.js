const API = "https://api.getstat.dev";
const REFRESH_MS = 5 * 60 * 1000;
const STARTED = "December 23, 2026";
const RECENT = 8;
const ALERT_DAYS = 7;
const RESEARCHER = "https://groups.google.com/a/mozilla.org/g/dev-security-policy/c/uTP46TjWem4";

// Browsers would show .su as Russia.
const NAMES = { su: "Former Soviet Union" };
const RULES = {
  "full replacement": ["Full replacement", "every name server was replaced at once, and none of the old addresses are still in use."],
  "quick reversal": ["Quick reversal", "the change was undone within 7 days."],
};
const LABELS = { suspicious: "Suspicious", routine: "Routine", none: "No change" };

const view = document.querySelector("#view");
const regions = new Intl.DisplayNames(["en"], { type: "region", fallback: "none" });

const sources = {
  zone: { path: "/country-codes", staleMinutes: 130, data: null, failed: false },
  servers: { path: "/dns-health", staleMinutes: 45, data: null, failed: false },
};
let search = "";
let filter = null;

function element(tag, content, className) {
  const node = document.createElement(tag);
  node.append(...[content ?? []].flat());
  if (className) node.className = className;
  return node;
}

function link(content, href, className) {
  const a = element("a", content, className);
  a.href = href;
  return a;
}

function list(items) {
  return element("ul", items.map((item) => element("li", item)));
}

function count(number, word) {
  return `${number} ${word}${number === 1 ? "" : "s"}`;
}

function countryName(code) {
  return NAMES[code] ?? regions.of(code.toUpperCase()) ?? `.${code}`;
}

function time(value, options) {
  const date = new Date(value);
  const node = element("time", options ? date.toLocaleDateString([], options) : date.toLocaleString());
  node.dateTime = value;
  node.title = value;
  return node;
}

function tag(label) {
  return element("span", LABELS[label] ?? label, `tag ${label}`);
}

function describe(change) {
  const before = change.before.servers;
  const after = change.after.servers;
  const removed = Object.keys(before).filter((host) => !after[host]).length;
  const added = Object.keys(after).filter((host) => !before[host]).length;
  const moved = Object.keys(before).filter((host) => after[host] && `${after[host]}` !== `${before[host]}`).length;
  const parts = [];
  if (removed && removed === Object.keys(before).length && added) {
    parts.push(`replaced all ${count(removed, "name server")}`);
  } else {
    if (removed) parts.push(`removed ${count(removed, "server")}`);
    if (added) parts.push(`added ${count(added, "server")}`);
  }
  if (moved) parts.push(`new addresses for ${count(moved, "name server")}`);
  if (change.kinds.includes("dnssec")) parts.push("DNSSEC keys changed");
  const text = parts.join(", ");
  return text[0].toUpperCase() + text.slice(1);
}

// The page after a source's data has loaded, or a message while it hasn't.
function waiting(source) {
  return element(
    "p",
    source.failed ? "The latest records couldn't be loaded. Trying again every 5 minutes." : "Loading the latest records…",
    source.failed ? "problem" : ""
  );
}

function freshness(source) {
  const minutes = Math.max(0, Math.round((Date.now() - new Date(source.data.checked_at)) / 60000));
  const stale = minutes > source.staleMinutes;
  return element(
    "p",
    [
      `Last check ${minutes} min ago, `,
      time(source.data.checked_at),
      ".",
      stale ? " The checks may have stopped." : "",
      source.failed ? " The newest records couldn't be loaded." : "",
    ],
    stale || source.failed ? "small problem" : "small muted"
  );
}

function changeRow(change) {
  return link(
    [
      element("span", time(change.first_seen, { month: "short", day: "numeric" }), "muted small"),
      element("b", `.${change.country_code}`, "mono"),
      element("span", describe(change)),
      tag(change.label),
    ],
    `#${change.id}`,
    "row"
  );
}

function changeRows(changes) {
  return changes.length
    ? changes.map(changeRow)
    : [element("p", `No changes recorded since the log began on ${STARTED}. That's normal: most days, nothing changes.`)];
}

function incidents() {
  const incident = (names, date, text, href) =>
    link([element("b", names), element("span", date, "muted small"), element("span", text)], href, "incident");
  return [
    element("h2", "Past incidents"),
    incident(
      ".gh, .sl and .as",
      "Sep 2026",
      "Certificates were issued to attackers for selected names. From public reports, not this log's own checks.",
      "#september-2026"
    ),
    incident(
      ".ug",
      "May 2026",
      "Two bursts of certificates in three days. From one researcher's report, not confirmed elsewhere.",
      RESEARCHER
    ),
  ];
}

function serverSummary() {
  const { data } = sources.servers;
  const answered = data?.servers.filter((server) => server.state === "UP").length;
  return [
    element("h2", "Public DNS servers"),
    data
      ? element("p", `${answered} of ${data.servers.length} answered the latest check from AWS in Oregon.`)
      : waiting(sources.servers),
    element("p", link("See response times", "#servers")),
  ];
}

function home() {
  const { data } = sources.zone;
  if (!data) {
    return [
      element("div", [element("div", [element("h1", "Country-code DNS log"), waiting(sources.zone)]), element("div", serverSummary())], "two"),
    ];
  }
  const oldest = Date.now() - ALERT_DAYS * 24 * 60 * 60 * 1000;
  const alerts = data.changes.filter(
    (change) => change.label === "suspicious" && new Date(change.first_seen) >= oldest
  ).length;
  return [
    element(
      "div",
      [
        element("div", [
          element("h1", alerts ? `${count(alerts, "suspicious change")} in the last ${ALERT_DAYS} days` : "Nothing suspicious right now"),
          element(
            "p",
            `This log checks who runs the DNS for all ${Object.keys(data.country_codes).length} country codes every hour, and records every change. Most changes are routine.`
          ),
          freshness(sources.zone),
        ]),
        element("div", [
          element("h2", "What to expect"),
          element("dl", [
            element("dt", "All changes"),
            element("dd", "About 14 a month, mostly routine"),
            element("dt", "Suspicious"),
            element("dd", "Rare. The rules matched nothing in the 2025 archive"),
          ]),
          element("p", "Based on public archives from March to October 2025.", "small muted"),
        ]),
      ],
      "two"
    ),
    element(
      "div",
      [
        element("div", [
          element("h2", "Latest changes"),
          ...changeRows(data.changes.slice(0, RECENT)),
          element("p", link("See every country code", "#country-codes"), "back"),
        ]),
        element("div", [...incidents(), element("div", serverSummary(), "section")]),
      ],
      "two"
    ),
  ];
}

function countryCodes() {
  const { data } = sources.zone;
  if (!data) return [element("h1", "Every country code, and who runs it"), waiting(sources.zone)];
  const codes = Object.keys(data.country_codes);
  const labels = {};
  for (const change of data.changes) {
    if (labels[change.country_code] !== "suspicious") labels[change.country_code] = change.label;
  }

  const tiles = codes.map((code) => {
    const label = labels[code] ?? "none";
    const tile = link(code, `#${code}`, label);
    tile.title = countryName(code);
    return { tile, code, label };
  });
  const empty = element("p", "No country code matches.", "muted");
  const apply = () => {
    const text = search.trim().toLowerCase().replace(/^\./, "");
    let shown = 0;
    for (const { tile, code, label } of tiles) {
      const match = (!filter || label === filter) && (code.startsWith(text) || countryName(code).toLowerCase().includes(text));
      tile.classList.toggle("off", !match);
      if (match) shown += 1;
    }
    empty.hidden = shown > 0;
  };

  const input = element("input");
  input.type = "search";
  input.placeholder = "Find a country or code";
  input.setAttribute("aria-label", input.placeholder);
  input.value = search;
  input.addEventListener("input", () => {
    search = input.value;
    apply();
  });
  const buttons = Object.keys(LABELS).map((label) => {
    const total = tiles.filter((item) => item.label === label).length;
    const button = element("button", [element("i", [], label), `${LABELS[label]} ${total}`]);
    button.type = "button";
    button.setAttribute("aria-pressed", filter === label);
    button.addEventListener("click", () => {
      filter = filter === label ? null : label;
      buttons.forEach((other) => other.setAttribute("aria-pressed", other === button && filter === label));
      apply();
    });
    return button;
  });
  apply();

  return [
    element("h1", "Every country code, and who runs it"),
    element("p", `${codes.length} country codes, colored by whether they've changed since ${STARTED}. Pick one to see who runs it.`),
    freshness(sources.zone),
    element("div", [input, ...buttons], "tools"),
    element("div", tiles.map((item) => item.tile), "grid"),
    empty,
    element("div", [element("h2", "All recorded changes"), ...changeRows(data.changes)], "section"),
  ];
}

function records(state, other, className) {
  const mark = (text, differs) => element("span", text, differs ? className : "");
  const servers = Object.entries(state.servers).map(([host, addresses]) => {
    const others = other?.servers[host];
    const list = addresses.flatMap((address, index) => [
      index ? ", " : "",
      mark(address, other && !others?.includes(address)),
    ]);
    return element("div", [mark(host, other && !others), element("small", list.length ? list : "address not in the root zone")], "record");
  });
  const keys = state.ds.map((key) => element("div", mark(key, other && !other.ds.includes(key)), "record"));
  return [
    ...(servers.length ? servers : [element("p", "None listed", "muted")]),
    element("h3", "DNSSEC keys"),
    ...(keys.length ? keys : [element("p", "Not set up", "muted")]),
  ];
}

function country(code) {
  const { data } = sources.zone;
  const state = data.country_codes[code];
  const changes = data.changes.filter((change) => change.country_code === code);
  return [
    link("All country codes", "#country-codes", "back"),
    element(
      "div",
      [
        element("b", `.${code}`),
        element("div", [
          element("h1", countryName(code)),
          element(
            "span",
            state
              ? `${count(Object.keys(state.servers).length, "name server")} · ${state.ds.length ? "DNSSEC on" : "DNSSEC not set up"}`
              : "No longer in the root zone",
            "muted"
          ),
        ]),
      ],
      "country"
    ),
    element(
      "div",
      [
        element("div", [element("h2", "Who runs it"), ...(state ? records(state) : [])]),
        element("div", [element("h2", "Change history"), ...changeRows(changes)]),
      ],
      "two"
    ),
  ];
}

function changePage(change) {
  const code = change.country_code;
  const related = change.reverses ?? change.reversed_by;
  const what = describe(change);
  return [
    link(`.${code}, ${countryName(code)}`, `#${code}`, "back"),
    element("h1", `.${code}: ${what.startsWith("DNSSEC") ? what : what[0].toLowerCase() + what.slice(1)}`),
    element("p", [tag(change.label), change.rules.length ? " It matched the rules below." : " It matched none of the rules for suspicious changes."]),
    element(
      "div",
      [
        element("div", [element("h2", "Before"), ...records(change.before, change.after, "gone")]),
        element("div", [element("h2", "After"), ...records(change.after, change.before, "new")]),
      ],
      "compare"
    ),
    element(
      "div",
      [
        element("div", [
          element("h2", "What is known"),
          element("dl", [
            element("dt", "Last seen before"),
            element("dd", time(change.last_seen_before)),
            element("dt", "First seen after"),
            element("dd", time(change.first_seen)),
            element("dt", "Root zone versions"),
            element("dd", `${change.serial_before} and ${change.serial_after}`, "mono"),
          ]),
          ...(change.rules.length
            ? [
                element("h2", "Why it was labeled suspicious"),
                list(
                  change.rules.map((rule) => {
                    const [name, meaning] = RULES[rule] ?? [rule, ""];
                    return [element("b", `${name}: `), meaning];
                  })
                ),
              ]
            : []),
          ...(related
            ? [element("p", link(change.reverses ? "See the change this one undid" : "See the change that undid this one", `#${related}`))]
            : []),
          element("p", "This label was set by rules, and nobody has reviewed it. It is evidence, not a verdict.", "small muted"),
        ]),
        element("div", [
          element("h2", "Cite this record"),
          element("pre", `dns.getstat.dev, .${code} change, first seen ${change.first_seen}. https://dns.getstat.dev/#${change.id}`),
        ]),
      ],
      "two"
    ),
  ];
}

function symbol(ms) {
  if (ms === null) return "X";
  if (ms < 20) return ".";
  if (ms < 50) return "+";
  if (ms < 100) return "*";
  return "!";
}

function milliseconds(value) {
  return value === null ? "-" : `${value} ms`;
}

function serverTable(servers) {
  const table = element("table");
  const head = table.createTHead().insertRow();
  const headings = ["Provider", "Nameserver", "IP address", "State", "Latest", "Min", "Avg", "Max", "Last 10 checks"];
  headings.forEach((text, index) => {
    const th = element("th", text, index > 3 && index < 8 ? "n" : "");
    th.scope = "col";
    head.append(th);
  });
  let category;
  let body;
  for (const server of servers) {
    if (server.category !== category) {
      category = server.category;
      body = table.createTBody();
      const heading = element("th", category);
      heading.colSpan = headings.length;
      heading.scope = "rowgroup";
      body.insertRow().append(heading);
    }
    const times = [server.latest_ms, server.min_ms, server.avg_ms, server.max_ms];
    body.insertRow().append(
      element("td", server.provider),
      element("td", server.nameserver),
      element("td", server.ip),
      element("td", server.state, server.state === "DOWN" ? "problem" : ""),
      ...times.map((value) => element("td", milliseconds(value), "n")),
      element("td", server.trend.map(symbol).join("").padStart(10), "trend")
    );
  }
  const scroll = element("div", table, "scroll");
  scroll.tabIndex = 0;
  scroll.setAttribute("role", "region");
  scroll.setAttribute("aria-label", "Results");
  return scroll;
}

function dnsServers() {
  const { data } = sources.servers;
  if (!data) return [element("h1", "Public DNS servers"), waiting(sources.servers)];
  const answered = data.servers.filter((server) => server.state === "UP").length;
  return [
    element("h1", `${answered} of ${data.servers.length} DNS servers answered`),
    element("p", [
      "Each server is asked for ",
      element("code", "example.com"),
      " every 15 minutes from AWS in Oregon. Times depend on distance from there. DOWN means the server didn't answer AWS within 2 seconds. Some networks only answer their own customers, so it may still be working for them.",
    ]),
    freshness(sources.servers),
    serverTable(data.servers),
    element("p", "In the last column, . is under 20 ms, + under 50 ms, * under 100 ms, ! 100 ms or more, and X no answer. The newest check is on the right.", "section small muted"),
  ];
}

function september() {
  const rows = [
    ["gh", "Sep 22", 23, "About 3 hours, including a pause of about an hour. A government site came first, then well-known brands."],
    ["sl", "Sep 25", 69, "At least 11 hours, probably starting with a government site."],
    ["as", "Sep 27", 10, "At least 19 hours, on a smaller set of names."],
  ];
  const most = Math.max(...rows.map((row) => row[2]));
  return [
    link("Home", "#", "back"),
    element("h1", "The .gh, .sl and .as incidents, September 2026"),
    element("p", [
      element("span", "From public reports", "tag"),
      " Attackers compromised three country-code registries, changed DNS records for selected names and obtained valid certificates for them, according to ",
      link("Google", "https://blog.google/security/chromes-response-to-recent-cctld-registry-hijacks/"),
      " and ",
      link("Ars Technica", "https://arstechnica.com/security/2026/10/hackers-obtain-counterfeit-tls-certificates-for-google-and-other-large-services/"),
      ".",
    ]),
    element(
      "div",
      [
        element("h2", "Certificates issued to attackers"),
        ...rows.map(([code, date, certificates]) => {
          const bar = element("i");
          bar.style.width = `${(certificates / most) * 100}%`;
          return element(
            "div",
            [element("span", [link(`.${code}`, `#${code}`, "mono"), element("span", ` ${date}`, "muted small")]), bar, element("b", `${certificates}`)],
            "bar"
          );
        }),
        element("p", ["One researcher's count, from ", link("posts to Mozilla's security policy list", RESEARCHER), ". Other counts are lower."], "small muted"),
      ],
      "section"
    ),
    element(
      "div",
      [
        element("div", [
          element("h2", "What happened where"),
          ...rows.flatMap(([code, date, , text]) => [element("h3", `.${code}, ${countryName(code)}, ${date}`), element("p", text)]),
        ]),
        element("div", [
          element("h2", "Would this log have shown it?"),
          element("p", "Probably not yet. Reports describe changes to selected names inside each country code. This log only sees changes to the country codes themselves."),
          element("h2", "What isn't known"),
          list(["Exactly which DNS records changed, and to what", "How the registries were compromised", "Every name that was affected"]),
        ]),
      ],
      "two section"
    ),
  ];
}

function about() {
  return [
    element("h1", "What this log records, and what it can't"),
    element(
      "div",
      [
        element("div", [
          element("h2", "What it checks"),
          element("p", [
            "Every country code, such as .gh or .uk, depends on a few servers listed in the internet's public ",
            link("root zone", "https://www.iana.org/domains/root/files"),
            ". Someone who takes over those servers can redirect websites and email across a whole country. Every hour, this log reads the root zone and records any change to those servers, their addresses or their DNSSEC keys.",
          ]),
          element("p", `Recording began on ${STARTED}.`),
          element("h2", "How changes are labeled"),
          element("p", [tag("suspicious"), " The change matches either of these rules:"]),
          list([
            [element("b", "Full replacement: "), "every name server is replaced at once, and none of the old addresses are still in use."],
            [element("b", "Quick reversal: "), "the change is undone within 7 days. Both changes are marked."],
          ]),
          element("p", [tag("routine"), " Everything else."]),
          element("h2", "What it can miss"),
          list([
            "A hijack of a single site, such as one bank or government domain",
            "A change that is made and undone between two checks",
            "Whether a change was planned",
          ]),
        ]),
        element("div", [
          element("h2", "Provided as-is"),
          element("p", "This data is collected automatically, isn't reviewed, and may be wrong or incomplete. \"Suspicious\" means that a change matched a published rule. It doesn't mean that anyone was hacked, and it isn't an accusation against anyone. Check it yourself before relying on it."),
          element("h2", "Get the data"),
          element("p", ["All of the country-code records are available as ", link("JSON", `${API}/country-codes`), "."]),
          element("p", ["They're free to use for any purpose under ", link("CC0", "https://creativecommons.org/publicdomain/zero/1.0/"), ". Credit is welcome but not required."]),
          element("h2", "Report a mistake"),
          element("p", ["If something looks wrong, please ", link("open an issue on GitHub", "https://github.com/edgevolt/dns-health-monitor/issues"), "."]),
        ]),
      ],
      "two"
    ),
  ];
}

const VIEWS = {
  "": ["", home],
  "country-codes": ["Country codes", countryCodes],
  servers: ["DNS servers", dnsServers],
  about: ["About the data", about],
  "september-2026": ["September 2026 incidents", september],
};

function currentPage(id) {
  if (Object.hasOwn(VIEWS, id)) return [VIEWS[id][0], VIEWS[id][1]()];
  const { data } = sources.zone;
  if (!data) return ["", [waiting(sources.zone)]];
  const change = data.changes.find((item) => item.id === id);
  if (change) return [`.${change.country_code} change`, changePage(change)];
  if (Object.hasOwn(data.country_codes, id) || data.changes.some((item) => item.country_code === id)) {
    return [`.${id}, ${countryName(id)}`, country(id)];
  }
  return ["Not found", [element("h1", "Nothing found here"), element("p", link("Go to the home page", "#"))]];
}

function show() {
  const id = location.hash.slice(1);
  const [title, content] = currentPage(id);
  document.title = title ? `${title} · dns.getstat.dev` : "dns.getstat.dev";
  view.replaceChildren(...content);
  for (const item of document.querySelectorAll("[data-view]")) {
    if (item.dataset.view === id) item.setAttribute("aria-current", "page");
    else item.removeAttribute("aria-current");
  }
}

async function load(source) {
  try {
    const response = await fetch(API + source.path);
    if (!response.ok) throw new Error(`The API answered ${response.status}`);
    const data = await response.json();
    if (!data.checked_at) throw new Error("No records yet");
    data.changes?.reverse();
    source.data = data;
    source.failed = false;
  } catch (error) {
    console.error(error);
    source.failed = true;
  }
}

async function refresh() {
  await Promise.all(
    Object.values(sources).map(async (source) => {
      await load(source);
      // Don't redraw the page while someone is using something on it.
      const active = document.activeElement;
      if (active === view || !view.contains(active)) show();
    })
  );
}

addEventListener("hashchange", () => {
  show();
  scrollTo(0, 0);
  view.focus({ preventScroll: true });
});
show();
refresh();
setInterval(refresh, REFRESH_MS);
