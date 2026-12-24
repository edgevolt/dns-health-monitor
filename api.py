import csv
import io
import json
import os
import re
import time
from datetime import datetime, timedelta, timezone
from email.utils import format_datetime
from xml.sax.saxutils import escape

import boto3
from boto3.dynamodb.conditions import Key

from certificates import RECORDS
from name_check import load_names
from zone_check import Storage

SITE = "https://dns.getstat.dev"
RUNS = 10
FEED_LENGTH = 50
CACHE_SECONDS = 60
NOTICE = (
    "Provided as-is under CC0. Collected automatically and not reviewed, so it may be wrong or incomplete. "
    "'Suspicious' means a change matched a published rule, not that anyone was hacked. "
    "See https://dns.getstat.dev/#about"
)
WHAT = {"name servers": "name servers", "addresses": "addresses", "dnssec": "DNSSEC keys"}

SHORT_NOTICE = "As-is, CC0, not reviewed: https://dns.getstat.dev/#about"
# Every name on the list so far has been watched since the first day.
STARTED = "2026-12-23"

table = boto3.resource("dynamodb").Table(os.environ["TABLE_NAME"])
cache = {}


def recent_results():
    today = datetime.now(timezone.utc).date()
    runs = {}
    for day in (today, today - timedelta(days=1)):
        query = {
            "KeyConditionExpression": Key("day").eq(day.isoformat()),
            "ScanIndexForward": False,
            "Limit": 500,
        }
        while True:
            page = table.query(**query)
            for item in page["Items"]:
                if item["checked_at"] not in runs and len(runs) == RUNS:
                    return runs
                runs.setdefault(item["checked_at"], []).append(item)
            if "LastEvaluatedKey" not in page:
                break
            query["ExclusiveStartKey"] = page["LastEvaluatedKey"]
    return runs


def summarize(runs):
    servers = {}
    for checked_at in sorted(runs):
        for item in runs[checked_at]:
            server = servers.setdefault(item["ip"], {"trend": []})
            latency = int(item["latency_ms"]) if "latency_ms" in item else None
            for field in ("provider", "category", "nameserver", "ip", "state"):
                server[field] = item[field]
            server["latest_ms"] = latency
            server["trend"].append(latency)

    for server in servers.values():
        times = [latency for latency in server["trend"] if latency is not None]
        server["min_ms"] = min(times) if times else None
        server["avg_ms"] = round(sum(times) / len(times)) if times else None
        server["max_ms"] = max(times) if times else None

    latest = max(runs, default=None)
    current = {item["ip"] for item in runs.get(latest, [])}
    return {
        "checked_at": latest,
        "servers": sorted(
            (s for s in servers.values() if s["ip"] in current),
            key=lambda s: (s["category"], s["provider"], s["nameserver"], s["ip"]),
        ),
    }


def dns_health():
    return summarize(recent_results())


def country_codes():
    storage = Storage()
    latest = storage.read("latest.json", None)
    if latest is None:
        raise RuntimeError("There are no country-code records to show")
    return {"notice": NOTICE, **latest, "changes": storage.read("changes.json", [])}


def names():
    storage = Storage()
    latest = storage.read("names/latest.json", None)
    if latest is None:
        raise RuntimeError("There are no name records to show")
    return {
        "notice": NOTICE,
        "checked_at": latest["checked_at"],
        "names": {
            name: {field: state[field] for field in ("country_code", "category", "servers", "site", "seen")}
            for name, state in latest["names"].items()
        },
        "changes": storage.read("name-changes.json", []),
    }


def feed_items(suspicious_only):
    storage = Storage()
    changes = storage.read("changes.json", []) + storage.read("name-changes.json", [])
    items = [
        {
            "id": f"{SITE}/#{change['id']}",
            "title": f"{change.get('name') or '.' + change['country_code']}: "
            f"{' and '.join(WHAT[kind] for kind in change['kinds'])} changed ({change['label']})",
            "text": f"Matched rules: {', '.join(change['rules']) or 'none'}. {NOTICE}",
            "time": change["first_seen"],
        }
        for change in changes
        if change["label"] == "suspicious" or not suspicious_only
    ]
    # One test entry a month, so subscribers can tell that a quiet feed still works.
    month = datetime.now(timezone.utc).strftime("%Y-%m")
    items.append(
        {
            "id": f"{SITE}/#feed-test-{month}",
            "title": "Monthly test: this feed is working",
            "text": "This is a test entry. Nothing changed.",
            "time": f"{month}-01T00:00:00Z",
        }
    )
    return sorted(items, key=lambda item: item["time"], reverse=True)[:FEED_LENGTH]


def rss(title, items):
    entries = "".join(
        f"<item><title>{escape(item['title'])}</title><link>{escape(item['id'])}</link>"
        f"<guid>{escape(item['id'])}</guid><description>{escape(item['text'])}</description>"
        f"<pubDate>{format_datetime(datetime.fromisoformat(item['time']))}</pubDate></item>"
        for item in items
    )
    return (
        '<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel>'
        f"<title>{title}</title><link>{SITE}</link><description>{escape(NOTICE)}</description>{entries}</channel></rss>"
    )


def json_feed(title, items):
    return json.dumps(
        {
            "version": "https://jsonfeed.org/version/1.1",
            "title": title,
            "home_page_url": SITE,
            "description": NOTICE,
            "items": [
                {
                    "id": item["id"],
                    "url": item["id"],
                    "title": item["title"],
                    "content_text": item["text"],
                    "date_published": item["time"],
                }
                for item in items
            ],
        }
    )


def feed(suspicious_only, write):
    title = "dns.getstat.dev: suspicious DNS changes" if suspicious_only else "dns.getstat.dev: all DNS changes"
    return write(title, feed_items(suspicious_only))


# Downloads


def spreadsheet(rows):
    """Write rows as CSV. The last column carries the notice, so it stays with the data."""
    output = io.StringIO()
    writer = csv.writer(output, lineterminator="\n")
    head, *rest = rows
    writer.writerow([*head, "notice"])
    for row in rest:
        # Host names come from other people's servers, so don't let a spreadsheet run one as a formula.
        cells = ["'" + cell if isinstance(cell, str) and cell[:1] in tuple("=+-@") else cell for cell in row]
        writer.writerow([*cells, SHORT_NOTICE])
    return output.getvalue()


def every_change(storage):
    changes = storage.read("changes.json", []) + storage.read("name-changes.json", [])
    return sorted(changes, key=lambda change: change["first_seen"])


def changes_json(storage):
    return json.dumps({"notice": NOTICE, "changes": every_change(storage)})


def changes_csv(storage):
    fields = ("id", "country_code", "name", "category", "label", "last_seen_before", "first_seen")
    rows = [[*fields, "kinds", "rules", "servers_before", "servers_after", "site_before", "site_after"]]
    for change in every_change(storage):
        sides = (change["before"], change["after"])
        rows.append(
            [
                *(change.get(field, "") for field in fields),
                "; ".join(change["kinds"]),
                "; ".join(change["rules"]),
                *(" ".join(side["servers"]) for side in sides),
                *(" ".join(side.get("site", ())) for side in sides),
            ]
        )
    return spreadsheet(rows)


def watch_list(storage):
    rows = [["name", "country_code", "category", "watched_since"]]
    rows += [[name, item["country_code"], item["category"], STARTED] for name, item in load_names().items()]
    return spreadsheet(rows)


def check_log(storage, day):
    zone, names = storage.read(f"checks/{day}.json", []), storage.read(f"names/checks/{day}.json", [])
    if not zone and not names:
        return None
    rows = [["checked_at", "check", "status", "changes", "unanswered", "waiting_for_agreement"]]
    rows += [[run["checked_at"], "country codes", run["status"], run["changes"], "", ""] for run in zone]
    rows += [
        [run["checked_at"], "names", "ok", run["changes"], " ".join(run["unanswered"]), " ".join(run["unsettled"])]
        for run in names
    ]
    return spreadsheet([rows[0], *sorted(rows[1:])])


def saved_file(key):
    def read(storage, value):
        saved = storage.read(key.format(value), None)
        return saved and json.dumps({"notice": NOTICE, **saved})

    return read


def name_certificates(storage, name):
    record = storage.read(RECORDS, {}).get(name)
    if not record or "complete_at" not in record:
        return None
    fields = ("complete_at", "issuers", "newest")
    return json.dumps({"notice": NOTICE, "name": name, **{field: record[field] for field in fields}})


JSON = "application/json"
CSV = "text/csv; charset=utf-8"
DAY = r"(\d{4}-\d{2}-\d{2})"
DOWNLOADS = [
    (r"changes\.json", JSON, changes_json),
    (r"changes\.csv", CSV, changes_csv),
    (r"watch-list\.csv", CSV, watch_list),
    (rf"checks/{DAY}\.csv", CSV, check_log),
    (rf"country-codes/{DAY}\.json", JSON, saved_file("snapshots/{}.json")),
    (rf"names/{DAY}\.json", JSON, saved_file("names/snapshots/{}.json")),
    (r"events/([\w.-]+)\.json", JSON, saved_file("events/{}.json")),
    (r"certificates/([\w.-]+)\.json", JSON, name_certificates),
]


def download(file):
    for pattern, content_type, build in DOWNLOADS:
        match = re.fullmatch(pattern, file, re.ASCII)
        if match:
            return content_type, build(Storage(), *match.groups())
    return JSON, None


RSS = "application/rss+xml; charset=utf-8"
PAGES = {
    "/dns-health": (JSON, lambda: json.dumps(dns_health())),
    "/country-codes": (JSON, lambda: json.dumps(country_codes())),
    "/names": (JSON, lambda: json.dumps(names())),
    "/feeds/all.xml": (RSS, lambda: feed(False, rss)),
    "/feeds/all.json": ("application/feed+json", lambda: feed(False, json_feed)),
    "/feeds/suspicious.xml": (RSS, lambda: feed(True, rss)),
    "/feeds/suspicious.json": ("application/feed+json", lambda: feed(True, json_feed)),
}


def handler(event, context):
    route = event.get("routeKey", "GET /dns-health").removeprefix("GET ")
    file = event.get("pathParameters", {}).get("file", "")
    path = route.replace("{file}", file)
    if route == "/data/{file+}":
        content_type, body = download(file)
    elif path in PAGES:
        content_type, build = PAGES[path]
        body, until = cache.get(path, (None, 0))
        if time.time() >= until:
            body = build()
            cache[path] = (body, time.time() + CACHE_SECONDS)
    else:
        content_type, body = JSON, None
    if body is None:
        return {
            "statusCode": 404,
            "headers": {"content-type": JSON, "access-control-allow-origin": SITE},
            "body": '{"error": "Not found"}',
        }
    return {
        "statusCode": 200,
        "headers": {
            "content-type": content_type,
            "cache-control": f"public, max-age={CACHE_SECONDS}",
            "access-control-allow-origin": SITE,
        },
        "body": body,
    }
