import json
import os
import time
from datetime import datetime, timedelta, timezone

import boto3
from boto3.dynamodb.conditions import Key

RUNS = 10
CACHE_SECONDS = 60

table = boto3.resource("dynamodb").Table(os.environ["TABLE_NAME"])
cache = {"body": None, "until": 0}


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


def handler(event, context):
    if time.time() >= cache["until"]:
        cache["body"] = json.dumps(summarize(recent_results()))
        cache["until"] = time.time() + CACHE_SECONDS
    return {
        "statusCode": 200,
        "headers": {
            "content-type": "application/json",
            "cache-control": f"public, max-age={CACHE_SECONDS}",
            "access-control-allow-origin": "https://dns.getstat.dev",
        },
        "body": cache["body"],
    }
