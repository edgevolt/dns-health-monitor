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
  "brand leaves home": ["Brand leaves home", "a big brand's domain points to a server never seen for that brand before."],
  "moving together": ["Moving together", "unrelated domains in one country code moved to the same new servers within 24 hours."],
  "quick reversal": ["Quick reversal", "the change was undone within 7 days."],
  "unexpected certificate": ["Unexpected certificate", "within 7 days of the change, the domain got a certificate from an issuer not seen for it before."],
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
  // Always UTC, so that people in different places can compare notes. Hovering shows the local time.
  const date = new Date(value);
  const text = value.replace("T", " ").replace("Z", " UTC");
  const node = element("time", options ? date.toLocaleDateString([], { ...options, timeZone: "UTC" }) : text);
  node.dateTime = value;
  node.title = localTime(value);
  return node;
}

function localTime(value) {
  return `${new Date(value).toLocaleString([], { dateStyle: "medium", timeStyle: "long" })}, your time`;
}

function timeWithLocal(value) {
  return [time(value), element("div", localTime(value), "small muted")];
}

function tag(label) {
  return element("span", LABELS[label] ?? label, `tag ${label}`);
}

function subject(change) {
  return change.name ?? `.${change.country_code}`;
}

// Changes to country codes and to watched domains, newest first.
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
      "Certificates were issued to attackers for selected domains. From public reports, not this log's own checks.",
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
              watched ? `, and for ${Object.keys(watched.names).length.toLocaleString()} well-known domains under them every 15 minutes` : ""
            }. It records every change, and most are routine.`
          ),
          freshness(watched ? sources.names : sources.zone),
          sources.names.failed ? element("p", "The well-known domains couldn't be loaded.", "small problem") : "",
        ]),
        element("div", [
          element("h2", "What to expect"),
          element("dl", [
            element("dt", "Country codes"),
            element("dd", "About 14 changes a month, mostly routine, based on public archives from 2025"),
            element("dt", "Domains"),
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
    element("p", `${codes.length} country codes, colored by whether they or their watched domains have changed since ${STARTED}. Pick one to see its name servers.`),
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
    const none = site.length ? "None of its own. The zone above it answers for this domain." : "None listed";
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
          element("h2", "Watched domains"),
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
  if (!data.newest.length) return [element("p", "No current certificates found for this exact domain.", "muted")];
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
            element("dd", timeWithLocal(change.last_seen_before)),
            element("dt", "First seen after"),
            element("dd", timeWithLocal(change.first_seen)),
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
          element("p", "Active for about an hour, and only on Google, YouTube and Microsoft domains."),
          element("h3", "Second burst, May 19–20"),
          element("p", "Active for under 2 hours, across a wider range of companies."),
        ]),
        element("div", [
          element("h2", "Would this log have shown it?"),
          element("p", "Possibly, if it had been running. It now asks Uganda's servers about domains like google.co.ug every 15 minutes. It would have shown a change to those domains' own name servers, but not changes to other records or to domains it doesn't watch."),
          element("h2", "What this page doesn't know"),
          list(["Exactly which DNS records changed, and to what", "How the hijack was done", "Every domain that was affected"]),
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
    ["as", "Sep 27", 10, "At least 19 hours, on a smaller set of domains."],
  ];
  return [
    link("Home", "#", "back"),
    element("h1", "The .gh, .sl and .as incidents, September 2026"),
    element("p", [
      element("span", "From public reports", "tag"),
      " Attackers compromised three country-code registries, changed DNS records for selected domains and obtained valid certificates for them, according to ",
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
          element("p", "Possibly, if it had been running. It now asks each country code's servers about domains like google.com.gh every 15 minutes. It would have shown a change to those domains' own name servers, but not changes to other records or to domains it doesn't watch."),
          element("h2", "What isn't known"),
          list(["Exactly which DNS records changed, and to what", "How the registries were compromised", "Every domain that was affected"]),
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
          element("p", "Every 15 minutes, it also asks each country code's own servers which name servers are listed for well-known domains, such as google.com.gh. The list covers big brands, sites that probably belong to the operators, and a few local ones. If an answer changes, it asks every server again before recording anything."),
          element("p", [
            "It also looks up each domain's certificates, the files that prove a website is genuine, in public logs through ",
            link("SSLMate", "https://sslmate.com/ct_search_api/"),
            ". Domains that changed in the last 7 days go first, and the rest take turns.",
          ]),
          element("p", `Recording began on ${STARTED}. Certificate lookups began later.`),
          element("h2", "How changes are labeled"),
          element("p", [tag("suspicious"), " The change matches any of these rules:"]),
          list([
            [element("b", "Full replacement: "), "every name server is replaced at once, and none of the old addresses are still in use. Moves between servers already known for the same brand don't count."],
            [element("b", "Brand leaves home: "), "a big brand's domain points to a server never seen for that brand before. A brand moving in five or more country codes at once doesn't count."],
            [element("b", "Moving together: "), "two or more unrelated domains in one country code move to the same new servers within 24 hours."],
            [element("b", "Quick reversal: "), "the change is undone within 7 days. Both changes are marked."],
            [element("b", "Unexpected certificate: "), "within 7 days of a change, the domain gets a certificate from an issuer not seen for it before. This needs an earlier certificate to compare with."],
          ]),
          element("p", [tag("routine"), " Everything else."]),
          element("h2", "What it can miss"),
          list([
            "A hijack of a domain that isn't on the list",
            "A change that is made and undone between two checks",
            "Certificates for other domains under a watched one, such as mail.google.com.gh",
            "Whether a change was planned",
          ]),
        ]),
        element("div", [
          element("h2", "Provided as-is"),
          element("p", "This data is collected automatically, isn't reviewed, and may be wrong or incomplete. \"Suspicious\" means that a change matched a published rule. It doesn't mean that anyone was hacked, and it isn't an accusation against anyone. Check it yourself before relying on it."),
          element("h2", "Get the data"),
          element("p", ["Everything here is free to download, with no account. ", link("See the downloads and feeds", "#data"), " or the ", link("FAQ", "#faq"), "."]),
          element("h2", "Report a mistake"),
          element("p", ["If something looks wrong, please ", link("open an issue on GitHub", "https://github.com/edgevolt/dns-health-monitor/issues"), "."]),
        ]),
      ],
      "two"
    ),
  ];
}

// Shown one at a time on the format page: address, title, introduction, example, fields. The examples must match what the checkers and api.py write.
const FORMATS = [
  [
    "change",
    "DNS change log (JSON)",
    "Every change has this shape, in the change log, the current name servers files and the change's own file, which is linked from its page on this site.",
    `{
  "id": "20270108T1430Z-example.gov.gh",
  "name": "example.gov.gh",
  "country_code": "gh",
  "category": "Government",
  "kinds": ["name servers"],
  "label": "suspicious",
  "rules": ["full replacement"],
  "last_seen_before": "2027-01-08T14:15:12Z",
  "first_seen": "2027-01-08T14:30:12Z",
  "before": {
    "servers": {
      "ns1.example.net": ["192.0.2.10"],
      "ns2.example.net": ["192.0.2.11"]
    },
    "site": []
  },
  "after": {
    "servers": {
      "ns1.example.org": ["198.51.100.7"],
      "ns2.example.org": ["198.51.100.8"]
    },
    "site": []
  },
  "servers_disagree": false
}`,
    [
      ["id", "Unique, and never reused. It's also the end of the change's address on this site."],
      ["name", "The watched domain. Missing when the country code itself changed."],
      ["country_code", "Two letters, without the dot"],
      ["category", "Why the domain is watched, such as Google, Bank or Government. Domains only."],
      ["kinds", "What changed: name servers, addresses or dnssec. There can be more than one."],
      ["label", "routine or suspicious"],
      ["rules", "The rules that made it suspicious. Empty when routine. A later check can add a rule and change the label."],
      ["last_seen_before", "The last check that still gave the old answer, in UTC"],
      ["first_seen", "The first check that gave the new answer, in UTC"],
      ["before, after", "The full records on each side of the change"],
      ["servers", "Each name server, with its IPv4 and IPv6 addresses"],
      ["site", "The domain's own address or alias, for a domain without its own name servers. Domains only."],
      ["ds", "The DNSSEC records in the root zone. Country codes only."],
      ["serial_before, serial_after", "The root zone versions compared. Country codes only."],
      ["servers_disagree", "true if the country code's servers gave different answers. Domains only."],
      ["reverses, reversed_by", "The id of the change this one undid, or that undid this one. Only there after a quick reversal."],
      ["certificates", "The certificates that matched the unexpected certificate rule. Only there after a match."],
      ["answers", "The raw reply from each server that was asked, by address. Only in the change's own file, for domains."],
    ],
  ],
  [
    "changes-csv",
    "DNS change log (CSV)",
    "The same changes, one per row, oldest first. Lists inside a cell are separated by a space, or by a semicolon for kinds and rules. The columns not listed here mean the same as in the JSON format.",
    `id,country_code,name,category,label,last_seen_before,first_seen,kinds,rules,servers_before,servers_after,site_before,site_after,notice
20270108T1430Z-example.gov.gh,gh,example.gov.gh,Government,suspicious,2027-01-08T14:15:12Z,2027-01-08T14:30:12Z,name servers,full replacement,ns1.example.net ns2.example.net,ns1.example.org ns2.example.org,,,"As-is, CC0, not reviewed: https://dns.getstat.dev/#about"`,
    [
      ["servers_before, servers_after", "Name servers only. Use the JSON file for their addresses and for DNSSEC records."],
      ["site_before, site_after", "Addresses, for a domain without its own name servers"],
      ["notice", "The last column of every CSV file, so it stays with the data"],
    ],
  ],
  [
    "country-codes",
    "Country-code name servers",
    "The daily file. The current name servers file is the same, plus a list of every change.",
    `{
  "checked_at": "2027-01-08T00:12:05Z",
  "serial": 2027010701,
  "country_codes": {
    "gh": {
      "servers": {
        "ns1.example.net": ["192.0.2.10", "2001:db8::10"],
        "ns2.example.net": ["192.0.2.11"]
      },
      "ds": ["12345 8 2 49FD46E6C4B45C55D4AC"]
    }
  }
}`,
    [
      ["checked_at", "When the check started, in UTC"],
      ["serial", "The version number of the root zone"],
      ["country_codes", "One entry for each country code"],
      ["ds", "Key tag, algorithm, digest type and digest. Empty if the country code doesn't use DNSSEC. The digest here is shortened."],
    ],
  ],
  [
    "domain-servers",
    "Watched domain name servers",
    "The daily file. The current name servers file is the same without the last three fields, plus a list of every change.",
    `{
  "checked_at": "2027-01-08T00:03:12Z",
  "names": {
    "example.gov.gh": {
      "country_code": "gh",
      "category": "Government",
      "servers": {
        "ns1.example.net": ["192.0.2.10"],
        "ns2.example.net": ["192.0.2.11"]
      },
      "site": [],
      "seen": "2027-01-08T00:03:12Z",
      "variants": [["servers", ["ns1.example.net", "ns2.example.net"]]],
      "said_by": {}
    }
  },
  "unsettled": []
}`,
    [
      ["seen", "The last check that got an answer, in UTC. If it's older than checked_at, this is an old answer."],
      ["servers and site", "Both empty means the domain doesn't exist, or exists without an address"],
      ["variants", "Each different answer the country code's servers gave. Usually there's one."],
      ["said_by", "Which server gave which variant, when they disagree"],
      ["unsettled", "Domains whose servers disagreed, waiting for the next check before anything is recorded"],
    ],
  ],
  [
    "monitoring-history",
    "Monitoring history",
    "One row for each check, so you can tell \"nothing changed\" from \"no check ran\".",
    `checked_at,check,status,changes,unanswered,waiting_for_agreement,notice
2027-01-08T14:00:05Z,country codes,ok,0,,,"As-is, CC0, not reviewed: https://dns.getstat.dev/#about"
2027-01-08T14:15:12Z,names,ok,0,example.com.gh,,"As-is, CC0, not reviewed: https://dns.getstat.dev/#about"`,
    [
      ["checked_at", "When the check started, in UTC"],
      ["check", "country codes, or names for the watched domains"],
      ["status", "ok, first check, or older copy ignored, when the root zone was older than the last one"],
      ["changes", "How many changes it recorded"],
      ["unanswered", "Domains that got no answer"],
      ["waiting_for_agreement", "Domains whose servers disagreed, waiting for the next check before anything is recorded"],
    ],
  ],
  [
    "watched-domains",
    "Watched domains",
    "One row for each watched domain.",
    `name,country_code,category,watched_since,notice
google.com.gh,gh,Google,2026-12-23,"As-is, CC0, not reviewed: https://dns.getstat.dev/#about"`,
    [
      ["name", "The watched domain"],
      ["country_code", "Two letters, without the dot"],
      ["category", "Why the domain is watched, such as Google, Bank or Government"],
      ["watched_since", "The first day it was checked, in UTC"],
      ["notice", "The last column of every CSV file, so it stays with the data"],
    ],
  ],
  [
    "certificates",
    "Certificate history",
    "Linked from each watched domain's page.",
    `{
  "name": "example.gov.gh",
  "complete_at": "2027-01-08T14:30:12Z",
  "issuers": { "Example CA": "2026-11-02T00:00:00Z" },
  "newest": [
    {
      "issuer": "Example CA",
      "not_before": "2026-11-02T00:00:00Z",
      "not_after": "2027-01-31T23:59:59Z",
      "sha256": "5f1c…"
    }
  ]
}`,
    [
      ["complete_at", "The last complete lookup, in UTC"],
      ["issuers", "Each issuer seen, with the start date of its earliest certificate found here"],
      ["newest", "Up to 20 certificates, newest first"],
      ["not_before, not_after", "When the certificate is valid, in UTC"],
      ["sha256", "The certificate's fingerprint, for looking it up elsewhere. It's shortened here."],
    ],
  ],
];

function downloads() {
  const today = new Date().toISOString().slice(0, 10);
  const files = [
    ["DNS change log", "change", [["CSV", "/data/changes.csv"], ["JSON", "/data/changes.json"]], "Every recorded change to a country code or watched domain since the log began: what kind it was, the old and new name servers, when it was seen, and whether it was labeled routine or suspicious."],
    ["Country-code name servers (daily)", "country-codes", [["JSON", `/data/country-codes/${today}.json`]], "The name servers, their addresses and the DNSSEC keys for every country code, such as .gh, at the first check of the day."],
    ["Watched domain name servers (daily)", "domain-servers", [["JSON", `/data/names/${today}.json`]], "The name servers for every watched domain, such as google.com.gh, at the first check of the day. A domain without its own name servers has its website address instead."],
    ["Monitoring history (daily)", "monitoring-history", [["CSV", `/data/checks/${today}.csv`]], "When this site ran each check, how many changes it found, and which domains got no answer. If a time is missing, no check ran then."],
    ["Watched domains", "watched-domains", [["CSV", "/data/watch-list.csv"]], "The well-known domains this site checks, such as google.com.gh, with each one's country code, category and start date."],
    ["Current name servers", "country-codes", [["Country codes", "/country-codes"], ["Domains", "/names"]], "The newest name servers for every country code or watched domain, plus every change so far, as JSON. This is what the website itself loads."],
    ["Change alerts: all", null, [["RSS", "/feeds/all.xml"], ["JSON", "/feeds/all.json"]], "A feed of every new change, for a feed reader or a script. One test entry a month shows that the feed works."],
    ["Change alerts: suspicious only", null, [["RSS", "/feeds/suspicious.xml"], ["JSON", "/feeds/suspicious.json"]], "The same feed, with only the changes labeled suspicious."],
  ];
  return [
    link("About the data", "#about", "back"),
    element("h1", "Get the data"),
    element("p", ["Free to download, with no account or key. The links are plain addresses, so a script can fetch them too. Every time is in UTC. For time zones, credit and older files, see the ", link("FAQ", "#faq"), "."]),
    element(
      "div",
      files.map(([name, format, links, text]) =>
        element("div", [
          element("b", name),
          element("span", links.flatMap(([label, path], index) => [index ? " · " : "", link(label, API + path)])),
          element("span", format ? [text, " ", link("See the format", `#format/${format}`)] : text),
        ], "incident")
      ),
      "section"
    ),
  ];
}

function dataFormat(part) {
  const current = FORMATS.find(([slug]) => slug === part) ?? FORMATS[0];
  const [, title, intro, example, fields] = current;
  const menu = element(
    "nav",
    FORMATS.map((format) => {
      const item = link(format[1], `#format/${format[0]}`);
      if (format === current) item.setAttribute("aria-current", "page");
      return item;
    }),
    "menu"
  );
  menu.setAttribute("aria-label", "Formats");
  return [
    link("Get the data", "#data", "back"),
    element("h1", "Data format"),
    element("p", "Pick a format to see an example and what each field means. The examples are made up, but the fields are the real ones. Every JSON file also starts with a notice about how the data may be used."),
    element(
      "div",
      [
        menu,
        element("div", [
          element("h2", title),
          element("p", intro),
          element("h3", "Example"),
          element("pre", example, example.startsWith("{") ? "" : "scroll"),
          element("h3", "Fields"),
          element("dl", fields.map(([field, text]) => element("div", [element("dt", field, "mono"), element("dd", text)])), "fields"),
        ]),
      ],
      "format section"
    ),
  ];
}

function faq() {
  const today = new Date().toISOString().slice(0, 10);
  const mono = (text) => element("span", text, "mono");
  const questions = [
    ["time-zone", "What time zone are the times in?", [
      element("p", ["UTC, always. In the files, a time looks like ", mono("2027-01-08T14:30:12Z"), ", where the Z means UTC. RSS uses its own format, ending in +0000, which is also UTC."]),
      element("p", "This website shows UTC too. Hover over a time to see it in your own time zone."),
    ]],
    ["how-often", "How often are the name servers checked?", [
      list([
        [element("b", "Country codes: "), "every hour, by reading the internet's public root zone."],
        [element("b", "Watched domains: "), "every 15 minutes, by asking each country code's own servers."],
        [element("b", "Public DNS servers: "), "every 15 minutes, on the ", link("DNS servers", "#servers"), " page."],
      ]),
      element("p", "All checks run from AWS in Oregon. If something looks different, it's checked again before a change is recorded."),
    ]],
    ["reviewed", "Does anyone review the data?", [
      element("p", ["No. It's collected and labeled automatically, using ", link("published rules", "#about"), ". Suspicious means that a change matched a rule, not that anyone was hacked. Routine means that it matched none, not that it's safe. Check the record yourself before acting on it."]),
    ]],
    ["credit", "How should I credit it?", [
      element("p", "Credit is welcome, but not required. For example:"),
      element("pre", `dns.getstat.dev, country-code DNS log, retrieved ${today}. https://dns.getstat.dev`),
      element("p", "Each change's own page has a line for citing just that change."),
    ]],
    ["license", "Can I use the data in my own work?", [
      element("p", ["Yes, for any purpose, under ", link("CC0", "https://creativecommons.org/publicdomain/zero/1.0/"), ". These are public DNS facts, and this project doesn't claim to own them. It's all provided as-is, with no warranty."]),
    ]],
    ["exact-time", "When exactly did a change happen?", [
      element("p", ["At some point between ", mono("last_seen_before"), " and ", mono("first_seen"), ". Those are the start times of the last check that gave the old answer and the first check that gave the new one."]),
      element("p", "A country-code change only appears here once it's in the published root zone."),
    ]],
    ["other-days", "How do I get data for another day?", [
      element("p", ["Change the date in a daily file's address, such as ", mono(`/data/checks/${today}.csv`), `. Daily files begin on ${STARTED} and run from midnight to midnight UTC. The newest day can be missing for up to an hour after midnight UTC, until its first check.`]),
    ]],
    ["missed", "Can it miss a hijack?", [
      element("p", ["Yes. It only sees the domains it watches, and a change that is made and undone between two checks won't appear. There's a longer list in ", link("About the data", "#about"), "."]),
    ]],
    ["mistake", "How do I report a mistake?", [
      element("p", [link("Open an issue on GitHub", "https://github.com/edgevolt/dns-health-monitor/issues"), "."]),
    ]],
  ];
  return [
    element("h1", "Frequently asked questions"),
    element(
      "div",
      questions.map(([id, question, answer]) => {
        const item = element("div", [element("h2", question), element("div", answer)], "question");
        item.id = id;
        return item;
      }),
      "section"
    ),
  ];
}

const VIEWS = {
  "": ["", home],
  "country-codes": ["Country codes", countryCodes],
  servers: ["DNS servers", dnsServers],
  about: ["About the data", about],
  data: ["Get the data", downloads],
  format: ["Data format", dataFormat],
  faq: ["FAQ", faq],
  "may-2026": ["May 2026 incident", may],
  "september-2026": ["September 2026 incidents", september],
};

function currentPage(id, part) {
  if (Object.hasOwn(VIEWS, id)) return [VIEWS[id][0], VIEWS[id][1](part)];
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
  // Some pages have parts with their own address, such as #format/check-log.
  const [id, part] = location.hash.slice(1).split("/");
  const [title, content] = currentPage(id, part);
  document.title = title ? `${title} · dns.getstat.dev` : "dns.getstat.dev";
  view.replaceChildren(...content);
  for (const item of document.querySelectorAll("[data-view]")) {
    if (item.dataset.view === id) item.setAttribute("aria-current", "page");
    else item.removeAttribute("aria-current");
  }
}

function scrollToPart() {
  const part = document.getElementById(location.hash.split("/")[1] || "none");
  if (part) part.scrollIntoView();
  else scrollTo(0, 0);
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
  scrollToPart();
  view.focus({ preventScroll: true });
});
show();
if (location.hash.includes("/")) scrollToPart();
refresh();
setInterval(refresh, REFRESH_MS);
