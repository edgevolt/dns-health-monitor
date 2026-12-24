"""Look up the public certificates issued for the well-known names, and flag unexpected ones."""

import json
import os
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta

from zone_check import TIME_FORMAT, add_rule

API = "https://api.certspotter.com/v1/issuances"
RULE = "unexpected certificate"
RECORDS = "names/certificates.json"
WATCH_DAYS = 7
# The free plan allows 100 lookups an hour, and this runs every 15 minutes.
LOOKUPS = 24
PAUSE_SECONDS = 0.5
MAX_SECONDS = 90
MAX_FAILURES = 3
KEEP = 20
# Certificates can be dated a little earlier than they were issued. Let's Encrypt uses an hour.
BACKDATED = timedelta(hours=2)


class Stopped(Exception):
    """The service won't answer more lookups for now."""


def api_key():
    parameter = os.environ.get("SSLMATE_KEY_PARAMETER")
    if not parameter:
        return os.environ.get("SSLMATE_KEY")
    import boto3

    ssm = boto3.client("ssm")
    try:
        return ssm.get_parameter(Name=parameter, WithDecryption=True)["Parameter"]["Value"].strip()
    except ssm.exceptions.ParameterNotFound:
        return None


def fetch(key, name, after):
    """Return the next certificates for a name, and how many seconds to wait before asking again."""
    query = {"domain": name, "expand": "issuer"}
    if after:
        query["after"] = after
    request = urllib.request.Request(
        f"{API}?{urllib.parse.urlencode(query)}",
        headers={"Authorization": f"Bearer {key}", "User-Agent": "dns-health-monitor"},
    )
    try:
        with urllib.request.urlopen(request, timeout=20) as response:
            wait = response.headers.get("Retry-After", "")
            return json.load(response), int(wait) if wait.isdigit() else 0
    except urllib.error.HTTPError as error:
        if error.code in (401, 403, 429):
            raise Stopped(f"SSLMate answered {error.code}") from error
        raise


def utc(value):
    return datetime.fromisoformat(value).strftime(TIME_FORMAT)


def add(record, issuances):
    for item in issuances:
        issuer = item["issuer"].get("friendly_name") or item["issuer"]["name"]
        start = utc(item["not_before"])
        record["issuers"][issuer] = min(start, record["issuers"].get(issuer, start))
        record["newest"].append(
            {"issuer": issuer, "not_before": start, "not_after": utc(item["not_after"]), "sha256": item["cert_sha256"]}
        )
        record["after"] = item["id"]
    record["newest"] = sorted(record["newest"], key=lambda item: item["not_before"], reverse=True)[:KEEP]


def recent_changes(history, now):
    oldest = (now - timedelta(days=WATCH_DAYS)).strftime(TIME_FORMAT)
    return [event for event in history if event["first_seen"] >= oldest]


def look_up(key, records, names, history, now):
    """Spend this run's lookups on recently changed names first, then on whichever waited longest."""
    changed = {event["name"] for event in recent_changes(history, now)}
    checked_at = now.strftime(TIME_FORMAT)

    def order(name):
        return name not in changed, records.get(name, {}).get("checked_at", "")

    due = [name for name in names if records.get(name, {}).get("ask_again", "") <= checked_at]
    lookups = failures = 0
    started = time.monotonic()
    for name in sorted(due, key=order):
        record = records.setdefault(name, {"after": None, "issuers": {}, "newest": []})
        while True:
            if lookups == LOOKUPS or time.monotonic() - started > MAX_SECONDS:
                return "ok", lookups
            if lookups:
                time.sleep(PAUSE_SECONDS)
            lookups += 1
            try:
                issuances, wait = fetch(key, name, record["after"])
            except Stopped as error:
                return str(error), lookups
            except OSError as error:
                print(f"{name}: {error}")
                record["checked_at"] = checked_at
                failures += 1
                if failures == MAX_FAILURES:
                    return "too many failures", lookups
                break
            add(record, issuances)
            if not issuances:
                record["checked_at"] = record["complete_at"] = checked_at
                record["ask_again"] = (now + timedelta(seconds=wait)).strftime(TIME_FORMAT)
                break
    return "ok", lookups


def flag(records, history, now):
    """Apply the rule to recent changes. Returns the changes it matched for the first time."""
    updated = []
    for event in recent_changes(history, now):
        record = records.get(event["name"])
        if RULE in event["rules"] or not record or "complete_at" not in record:
            continue
        start = (datetime.fromisoformat(event["last_seen_before"]) - BACKDATED).strftime(TIME_FORMAT)
        known = {issuer for issuer, first in record["issuers"].items() if first < start}
        unexpected = [
            item for item in record["newest"] if item["not_before"] >= start and item["issuer"] not in known
        ]
        # Without an earlier certificate, there is nothing to compare with.
        if known and unexpected:
            add_rule(event, RULE)
            event["certificates"] = unexpected
            updated.append(event)
    return updated


def run(storage, names, now):
    key = api_key()
    if not key:
        return {"status": "no key"}
    records = storage.read(RECORDS, {})
    history = storage.read("name-changes.json", [])
    status, lookups = look_up(key, records, names, history, now)
    updated = flag(records, history, now)
    if updated:
        for item in updated:
            saved = storage.read(f"events/{item['id']}.json", {})
            storage.write(f"events/{item['id']}.json", {**saved, **item})
        storage.write("name-changes.json", history)
    storage.write(RECORDS, records)
    return {
        "status": status,
        "lookups": lookups,
        "names": sum("complete_at" in record for record in records.values()),
        "unexpected": len(updated),
    }
