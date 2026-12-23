import json
import os
import time
from datetime import datetime, timedelta, timezone

import boto3
from boto3.dynamodb.conditions import Key

from zone_check import Storage

RUNS = 10
CACHE_SECONDS = 60
NOTICE = (
    "Provided as-is under CC0. Collected automatically and not reviewed, so it may be wrong or incomplete. "
    "'Suspicious' means a change matched a published rule, not that anyone was hacked. "
    "See https://dns.getstat.dev/country-codes#about"
)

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


ROUTES = {"GET /country-codes": country_codes}


def handler(event, context):
    build = ROUTES.get(event.get("routeKey"), dns_health)
    body, until = cache.get(build, (None, 0))
    if time.time() >= until:
        body = json.dumps(build())
        cache[build] = (body, time.time() + CACHE_SECONDS)
    return {
        "statusCode": 200,
        "headers": {
            "content-type": "application/json",
            "cache-control": f"public, max-age={CACHE_SECONDS}",
            "access-control-allow-origin": "https://dns.getstat.dev",
        },
        "body": body,
    }
