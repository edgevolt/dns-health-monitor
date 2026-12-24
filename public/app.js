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
  "brand leaves home": ["Brand leaves home", "a big brand's name points to a server never seen for that brand before."],
  "moving together": ["Moving together", "unrelated names in one country code moved to the same new servers within 24 hours."],
  "quick reversal": ["Quick reversal", "the change was undone within 7 days."],
  "unexpected certificate": ["Unexpected certificate", "within 7 days of the change, the name got a certificate from an issuer not seen for it before."],
};
const LABELS = { suspicious: "Suspicious", routine: "Routine", none: "No change" };

const view = document.querySelector("#view");
const regions = new Intl.DisplayNames(["en"], { type: "region", fallback: "none" });

const sources = {
  zone: { path: "/country-codes", staleMinutes: 130, data: null, failed: false },
  names: { path: "/names", staleMinutes: 45, data: null, failed: false },
  servers: { path: "/dns-health", staleMinutes: 45, data: null, failed: false },
};
// Each name's certificates, loaded when its page is opened.
const certificates = {};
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

function subject(change) {
  return change.name ?? `.${change.country_code}`;
}

// Changes to country codes and to watched names, newest first.
function allChanges() {
  return [...(sources.zone.data?.changes ?? []), ...(sources.names.data?.changes ?? [])].sort((a, b) =>
    b.first_seen.localeCompare(a.first_seen)
  );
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
  if (moved && !change.name) parts.push(`new addresses for ${count(moved, "name server")}`);
  if (change.name && change.kinds.includes("addresses")) parts.push("website address changed");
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
      element("b", subject(change), "mono"),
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
      "Two bursts of certificates in four days. From one researcher's report, not this log's own checks.",
      "#may-2026"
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
  const changes = allChanges();
  const watched = sources.names.data;
  const oldest = Date.now() - ALERT_DAYS * 24 * 60 * 60 * 1000;
  const alerts = changes.filter(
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
            `This log checks the name servers for all ${Object.keys(data.country_codes).length} country codes every hour${
              watched ? `, and for ${Object.keys(watched.names).length.toLocaleString()} well-known names under them every 15 minutes` : ""
            }. It records every change, and most are routine.`
          ),
          freshness(watched ? sources.names : sources.zone),
          sources.names.failed ? element("p", "The well-known names couldn't be loaded.", "small problem") : "",
        ]),
        element("div", [
          element("h2", "What to expect"),
          element("dl", [
            element("dt", "Country codes"),
            element("dd", "About 14 changes a month, mostly routine, based on public archives from 2025"),
            element("dt", "Names"),
            element("dd", `Not known yet. Counting began ${STARTED}`),
          ]),
          element("p", [
            "Follow along by RSS: ",
            link("suspicious changes", `${API}/feeds/suspicious.xml`),
            " or ",
            link("all changes", `${API}/feeds/all.xml`),
            ".",
          ]),
        ]),
      ],
      "two"
    ),
    element(
      "div",
      [
        element("div", [
          element("h2", "Latest changes"),
          ...changeRows(changes.slice(0, RECENT)),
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
  if (!data) return [element("h1", "Every country code and its name servers"), waiting(sources.zone)];
  const codes = Object.keys(data.country_codes);
  const changes = allChanges();
  const labels = {};
  for (const change of changes) {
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
    element("h1", "Every country code and its name servers"),
    element("p", `${codes.length} country codes, colored by whether they or their watched names have changed since ${STARTED}. Pick one to see its name servers.`),
    freshness(sources.zone),
    element("div", [input, ...buttons], "tools"),
    element("div", tiles.map((item) => item.tile), "grid"),
    empty,
    element("div", [element("h2", "All recorded changes"), ...changeRows(changes)], "section"),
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
  if (!state.ds) {
    const site = state.site.map((address) => element("div", mark(address, other && !other.site.includes(address)), "record"));
    const none = site.length ? "None of its own. The zone above it answers for this name." : "None listed";
    return [
      ...(servers.length ? servers : [element("p", none, "muted")]),
      ...(site.length ? [element("h3", "Website address"), ...site] : []),
    ];
  }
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
  const changes = allChanges().filter((change) => change.country_code === code);
  const names = Object.entries(sources.names.data?.names ?? {}).filter(([, item]) => item.country_code === code);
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
        element("div", [element("h2", "Name servers"), ...(state ? records(state) : [])]),
        element("div", [
          element("h2", "Watched names"),
          ...(sources.names.data
            ? names.map(([name, item]) =>
                link([element("b", name, "mono"), element("span", item.category, "muted small")], `#${name}`, "watched")
              )
            : [waiting(sources.names)]),
          sources.names.data && !names.length ? element("p", "None yet.", "muted") : "",
          element("h2", "Change history"),
          ...changeRows(changes),
        ]),
      ],
      "two"
    ),
  ];
}

function certificateList(items) {
  return items.map((item) =>
    element(
      "div",
      [
        link(item.issuer, `https://crt.sh/?q=${item.sha256}`),
        element("small", ["Valid from ", time(item.not_before, { dateStyle: "medium" }), " to ", time(item.not_after, { dateStyle: "medium" })]),
      ],
      "record"
    )
  );
}

async function loadCertificates(name) {
  certificates[name] = { state: "loading" };
  try {
    const response = await fetch(`${API}/data/certificates/${name}.json`);
    if (response.status === 404) {
      certificates[name] = { state: "waiting" };
    } else {
      if (!response.ok) throw new Error(`The API answered ${response.status}`);
      certificates[name] = { state: "loaded", data: await response.json() };
    }
  } catch (error) {
    console.error(error);
    certificates[name] = { state: "failed" };
  }
  if (location.hash === `#${name}`) show();
}

function certificateSection(name) {
  if (!certificates[name]) loadCertificates(name);
  const { state, data } = certificates[name];
  const messages = {
    loading: "Loading…",
    waiting: "Not looked up yet.",
    failed: "The certificates couldn't be loaded.",
  };
  if (state !== "loaded") return [element("p", messages[state], state === "failed" ? "problem" : "muted")];
  if (!data.newest.length) return [element("p", "No current certificates found for this exact name.", "muted")];
  return [
    ...certificateList(data.newest.slice(0, 5)),
    element("p", ["Newest first. Last looked up ", time(data.complete_at), ". ", link("All the details as JSON", `${API}/data/certificates/${name}.json`)], "small muted"),
  ];
}

function namePage(name) {
  const state = sources.names.data.names[name];
  const code = state.country_code;
  const operator = "This may be the country code operator's own site. The address was guessed, so it could belong to someone else.";
  return [
    link(`.${code}, ${countryName(code)}`, `#${code}`, "back"),
    element("h1", name, "wrap"),
    element("p", [element("span", state.category, "tag"), ` According to .${code}'s own DNS servers, asked every 15 minutes.`]),
    element("p", ["Last answer: ", time(state.seen)], "small muted"),
    ...(state.category === "Operator" ? [element("p", operator, "small muted")] : []),
    element(
      "div",
      [
        element("div", [element("h2", "Current DNS records"), ...records(state), element("h2", "Certificates"), ...certificateSection(name)]),
        element("div", [
          element("h2", "Change history"),
          ...changeRows(allChanges().filter((change) => change.name === name)),
        ]),
      ],
      "two"
    ),
  ];
}

function changePage(change) {
  const code = change.country_code;
  const related = change.reverses ?? change.reversed_by;
  const what = describe(change);
  const name = subject(change);
  return [
    link(change.name ?? `.${code}, ${countryName(code)}`, `#${change.name ?? code}`, "back"),
    element("h1", `${name}: ${what.startsWith("DNSSEC") ? what : what[0].toLowerCase() + what.slice(1)}`, "wrap"),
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
            ...(change.name
              ? [element("dt", "Country code"), element("dd", link(`.${code}, ${countryName(code)}`, `#${code}`))]
              : [
                  element("dt", "Root zone versions"),
                  element("dd", `${change.serial_before} and ${change.serial_after}`, "mono"),
                ]),
          ]),
          ...(change.servers_disagree
            ? [element("p", `.${code}'s servers gave different answers, so "After" combines them.`)]
            : []),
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
          ...(change.certificates
            ? [element("h2", "Unexpected certificates"), ...certificateList(change.certificates)]
            : []),
          ...(related
            ? [element("p", link(change.reverses ? "See the change this one undid" : "See the change that undid this one", `#${related}`))]
            : []),
          element("p", "This label was set by rules, and nobody has reviewed it. It is evidence, not a verdict.", "small muted"),
        ]),
        element("div", [
          element("h2", "Check it yourself"),
          element("p", link(change.name ? "The full record, with every server's raw answer (JSON)" : "The full record (JSON)", `${API}/data/events/${change.id}.json`)),
          element("h2", "Cite this record"),
          element("pre", `dns.getstat.dev, ${name} change, first seen ${change.first_seen}. https://dns.getstat.dev/#${change.id}`),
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
      " every 15 minutes from AWS in Oregon. Times depend on distance from there. DOWN means the server didn't answer AWS three times in a row, a few seconds apart. Some networks only answer their own customers, so it may still be working for them.",
    ]),
    freshness(sources.servers),
    serverTable(data.servers),
    element("p", "In the last column, . is under 20 ms, + under 50 ms, * under 100 ms, ! 100 ms or more, and X no answer. The newest check is on the right.", "section small muted"),
  ];
}

function certificateBars(rows) {
  const most = Math.max(...rows.map(([, certificates]) => certificates));
  return rows.map(([label, certificates]) => {
    const bar = element("i");
    bar.style.width = `${(certificates / most) * 100}%`;
    return element("div", [element("span", label), bar, element("b", `${certificates}`)], "bar");
  });
}

function may() {
  return [
    link("Home", "#", "back"),
    element("h1", "The .ug incident, May 2026"),
    element("p", [
      element("span", "From one researcher's report", "tag"),
      " Certificates for well-known brands were issued in two short bursts after a hijack of Uganda's country code, according to ",
      link("a post to Mozilla's security policy list", RESEARCHER),
      ". The post says the incident is already publicly documented, but this page relies on that post alone.",
    ]),
    element(
      "div",
      [
        element("h2", "Certificates in each burst"),
        ...certificateBars([
          [[link(".ug", "#ug", "mono"), element("span", " May 17", "muted small")], 7],
          [[link(".ug", "#ug", "mono"), element("span", " May 19–20", "muted small")], 32],
        ]),
        element("p", "The researcher's count. Certificates that had already expired may be missing.", "small muted"),
      ],
      "section"
    ),
    element(
      "div",
      [
        element("div", [
          element("h2", "What happened when"),
          element("h3", "First burst, May 17"),
          element("p", "Active for about an hour, and only on Google, YouTube and Microsoft names."),
          element("h3", "Second burst, May 19–20"),
          element("p", "Active for under 2 hours, across a wider range of companies."),
        ]),
        element("div", [
          element("h2", "Would this log have shown it?"),
          element("p", "Possibly, if it had been running. It now asks Uganda's servers about names like google.co.ug every 15 minutes. It would have shown a change to those names' own name servers, but not changes to other records or to names it doesn't watch."),
          element("h2", "What this page doesn't know"),
          list(["Exactly which DNS records changed, and to what", "How the hijack was done", "Every name that was affected"]),
        ]),
      ],
      "two section"
    ),
  ];
}

function september() {
  const rows = [
    ["gh", "Sep 22", 23, "About 3 hours, including a pause of about an hour. A government site came first, then well-known brands."],
    ["sl", "Sep 25", 69, "At least 11 hours, probably starting with a government site."],
    ["as", "Sep 27", 10, "At least 19 hours, on a smaller set of names."],
  ];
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
        ...certificateBars(
          rows.map(([code, date, certificates]) => [
            [link(`.${code}`, `#${code}`, "mono"), element("span", ` ${date}`, "muted small")],
            certificates,
          ])
        ),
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
          element("p", "Possibly, if it had been running. It now asks each country code's servers about names like google.com.gh every 15 minutes. It would have shown a change to those names' own name servers, but not changes to other records or to names it doesn't watch."),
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
          element("p", "Every 15 minutes, it also asks each country code's own servers which name servers are listed for well-known names, such as google.com.gh. The list covers big brands, sites that probably belong to the operators, and a few local ones. If an answer changes, it asks every server again before recording anything."),
          element("p", [
            "It also looks up each name's certificates, the files that prove a website is genuine, in public logs through ",
            link("SSLMate", "https://sslmate.com/ct_search_api/"),
            ". Names that changed in the last 7 days go first, and the rest take turns.",
          ]),
          element("p", `Recording began on ${STARTED}. Certificate lookups began later.`),
          element("h2", "How changes are labeled"),
          element("p", [tag("suspicious"), " The change matches any of these rules:"]),
          list([
            [element("b", "Full replacement: "), "every name server is replaced at once, and none of the old addresses are still in use. Moves between servers already known for the same brand don't count."],
            [element("b", "Brand leaves home: "), "a big brand's name points to a server never seen for that brand before. A brand moving in five or more country codes at once doesn't count."],
            [element("b", "Moving together: "), "two or more unrelated names in one country code move to the same new servers within 24 hours."],
            [element("b", "Quick reversal: "), "the change is undone within 7 days. Both changes are marked."],
            [element("b", "Unexpected certificate: "), "within 7 days of a change, the name gets a certificate from an issuer not seen for it before. This needs an earlier certificate to compare with."],
          ]),
          element("p", [tag("routine"), " Everything else."]),
          element("h2", "What it can miss"),
          list([
            "A hijack of a name that isn't on the list",
            "A change that is made and undone between two checks",
            "Certificates for other names under a watched one, such as mail.google.com.gh",
            "Whether a change was planned",
          ]),
        ]),
        element("div", [
          element("h2", "Provided as-is"),
          element("p", "This data is collected automatically, isn't reviewed, and may be wrong or incomplete. \"Suspicious\" means that a change matched a published rule. It doesn't mean that anyone was hacked, and it isn't an accusation against anyone. Check it yourself before relying on it."),
          element("h2", "Get the data"),
          element("p", ["Everything here is free to download, with no account. ", link("See the downloads and feeds", "#data"), "."]),
          element("h2", "Report a mistake"),
          element("p", ["If something looks wrong, please ", link("open an issue on GitHub", "https://github.com/edgevolt/dns-health-monitor/issues"), "."]),
        ]),
      ],
      "two"
    ),
  ];
}

function downloads() {
  const today = new Date().toISOString().slice(0, 10);
  const files = [
    ["Every change", [["CSV", "/data/changes.csv"], ["JSON", "/data/changes.json"]], "Every recorded change to a country code or watched name since the log began: what kind it was, the old and new name servers, when it was seen, and whether it was labeled routine or suspicious."],
    ["Country codes, daily snapshot", [["JSON", `/data/country-codes/${today}.json`]], "The name servers, their addresses and the DNSSEC keys for every country code, such as .gh, at the first check of the day."],
    ["Watched names, daily snapshot", [["JSON", `/data/names/${today}.json`]], "The name servers for every watched name, such as google.com.gh, at the first check of the day. A name without its own name servers has its website address instead."],
    ["Check log, daily", [["CSV", `/data/checks/${today}.csv`]], "When each check ran, how many changes it found, and which names got no answer. If a time is missing, no check ran then."],
    ["Watch list", [["CSV", "/data/watch-list.csv"]], "The well-known names this site checks, such as google.com.gh, with each one's country code, category and start date."],
    ["Latest records", [["Country codes", "/country-codes"], ["Names", "/names"]], "The newest name servers for every country code or watched name, plus every change so far, as JSON. This is what the website itself loads."],
    ["Feed of every change", [["RSS", "/feeds/all.xml"], ["JSON", "/feeds/all.json"]], "For a feed reader, to hear about new changes. One test entry a month shows that the feed works."],
    ["Feed of suspicious changes", [["RSS", "/feeds/suspicious.xml"], ["JSON", "/feeds/suspicious.json"]], "The same feed, with only the changes labeled suspicious."],
  ];
  return [
    link("About the data", "#about", "back"),
    element("h1", "Get the data"),
    element("p", "Free to download, with no account or key. The links are plain addresses, so a script can fetch them too."),
    element("p", "Most files list name servers: the servers that tell the rest of the internet where a domain's websites and email are. If they change unexpectedly, someone may have taken control of the domain."),
    element(
      "div",
      files.map(([name, links, text]) =>
        element("div", [
          element("b", name),
          element("span", links.flatMap(([label, path], index) => [index ? " · " : "", link(label, API + path)])),
          element("span", text),
        ], "incident")
      ),
      "section"
    ),
    element(
      "div",
      [
        element("div", [
          element("h2", "Other days"),
          element("p", `Daily files begin on ${STARTED}. Change the date in the address to get another day. Days and times are in UTC, so the newest day can be missing for a few minutes after midnight UTC.`),
          element("h2", "A single change"),
          element("p", "Each change's own page links to its full record, including each server's raw answer."),
          element("h2", "What the fields mean"),
          element("dl", [
            element("dt", "last_seen_before"),
            element("dd", "The last check that still gave the old answer"),
            element("dt", "first_seen"),
            element("dd", "The first check that gave the new one"),
            element("dt", "servers"),
            element("dd", "The name servers, with their addresses"),
            element("dt", "site"),
            element("dd", "A website address, for names without name servers of their own"),
            element("dt", "ds"),
            element("dd", "DNSSEC keys"),
            element("dt", "rules"),
            element("dd", "The rules that made a change suspicious"),
          ]),
        ]),
        element("div", [
          element("h2", "License"),
          element("p", ["Free to use for any purpose under ", link("CC0", "https://creativecommons.org/publicdomain/zero/1.0/"), ". These are public DNS facts, and this project doesn't claim to own them. It's all provided as-is, with no warranty."]),
          element("h2", "Suggested credit"),
          element("p", "Welcome, but not required."),
          element("pre", `dns.getstat.dev, country-code DNS log, retrieved ${today}. https://dns.getstat.dev`),
        ]),
      ],
      "two section"
    ),
  ];
}

const VIEWS = {
  "": ["", home],
  "country-codes": ["Country codes", countryCodes],
  servers: ["DNS servers", dnsServers],
  about: ["About the data", about],
  data: ["Get the data", downloads],
  "may-2026": ["May 2026 incident", may],
  "september-2026": ["September 2026 incidents", september],
};

function currentPage(id) {
  if (Object.hasOwn(VIEWS, id)) return [VIEWS[id][0], VIEWS[id][1]()];
  const { data } = sources.zone;
  if (!data) return ["", [waiting(sources.zone)]];
  const change = allChanges().find((item) => item.id === id);
  if (change) return [`${subject(change)} change`, changePage(change)];
  if (Object.hasOwn(sources.names.data?.names ?? {}, id)) return [id, namePage(id)];
  if (id.includes(".") && !sources.names.data) return ["", [waiting(sources.names)]];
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
