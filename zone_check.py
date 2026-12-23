"""Record who runs every country-code domain, and what changed since the last check."""

import gzip
import ipaddress
import json
import os
import re
import time
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

ZONE_URL = "https://www.internic.net/domain/root.zone"
CONFIRM_SECONDS = 20
MIN_COUNTRY_CODES = 240
MAX_MISSING = 3
REVERSAL_DAYS = 7
TIME_FORMAT = "%Y-%m-%dT%H:%M:%SZ"

COUNTRY_CODE = re.compile(r"[a-z]{2}\.")


class Storage:
    """Files in an S3 bucket, or in a local folder when BUCKET_NAME isn't set."""

    def __init__(self):
        self.bucket = os.environ.get("BUCKET_NAME")
        self.folder = Path(os.environ.get("DATA_DIR", "zone-data"))
        if self.bucket:
            import boto3

            self.s3 = boto3.client("s3")

    def read(self, key, default):
        if self.bucket:
            try:
                body = self.s3.get_object(Bucket=self.bucket, Key=key)["Body"].read()
            except self.s3.exceptions.NoSuchKey:
                return default
        else:
            path = self.folder / key
            if not path.exists():
                return default
            body = path.read_bytes()
        return json.loads(body)

    def write(self, key, body, content_type="application/json"):
        if not isinstance(body, bytes):
            body = json.dumps(body, sort_keys=True).encode()
        if self.bucket:
            self.s3.put_object(Bucket=self.bucket, Key=key, Body=body, ContentType=content_type)
        else:
            path = self.folder / key
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(body)


def download():
    with urllib.request.urlopen(ZONE_URL, timeout=30) as response:
        return response.read()


def parse(raw):
    """Return the zone's serial number and each country code's servers, addresses and DS records."""
    serial = None
    servers, keys, addresses = {}, {}, {}
    for line in raw.decode("ascii").splitlines():
        fields = line.split(None, 4)
        if len(fields) < 5:
            continue
        name, _, _, kind, value = fields
        name = name.lower()
        if kind == "SOA" and name == ".":
            serial = int(value.split()[2])
        elif kind == "NS" and COUNTRY_CODE.fullmatch(name):
            servers.setdefault(name[:-1], set()).add(value.lower())
        elif kind == "DS" and COUNTRY_CODE.fullmatch(name):
            keys.setdefault(name[:-1], set()).add(" ".join(value.upper().split()))
        elif kind in ("A", "AAAA"):
            # The same IPv6 address can be written in several ways, so use one form.
            addresses.setdefault(name, set()).add(str(ipaddress.ip_address(value.strip())))

    if serial is None or len(servers) < MIN_COUNTRY_CODES:
        raise RuntimeError(f"The root zone looks incomplete: {len(servers)} country codes")
    return serial, {
        code: {
            "servers": {host[:-1]: sorted(addresses.get(host, ())) for host in sorted(hosts)},
            "ds": sorted(keys.get(code, ())),
        }
        for code, hosts in sorted(servers.items())
    }


def kinds_of_change(before, after):
    old, new = before["servers"], after["servers"]
    kinds = []
    if old.keys() != new.keys():
        kinds.append("name servers")
    if any(old[host] != new[host] for host in old.keys() & new.keys()):
        kinds.append("addresses")
    if before["ds"] != after["ds"]:
        kinds.append("dnssec")
    return kinds


def fully_replaced(before, after):
    old, new = before["servers"], after["servers"]
    old_addresses = {address for host in old.values() for address in host}
    new_addresses = {address for host in new.values() for address in host}
    return bool(old and new) and not (old.keys() & new.keys() or old_addresses & new_addresses)


def find_reversed(event, history, now):
    """Find a recent change that this one puts back the way it was."""
    if event["kinds"] == ["dnssec"]:
        return None
    oldest = (now - timedelta(days=REVERSAL_DAYS)).strftime(TIME_FORMAT)
    for earlier in reversed(history):
        if (
            earlier["country_code"] == event["country_code"]
            and earlier["first_seen"] >= oldest
            and earlier["kinds"] != ["dnssec"]
            and earlier["before"]["servers"] == event["after"]["servers"]
        ):
            return earlier
    return None


def add_rule(event, rule):
    event["label"] = "suspicious"
    if rule not in event["rules"]:
        event["rules"].append(rule)


def compare(previous, serial, current, history, now):
    """Return the new events, plus any earlier events whose label they change."""
    empty = {"servers": {}, "ds": []}
    known = {event["id"] for event in history}
    new, updated = [], []
    for code in sorted(previous["country_codes"].keys() | current.keys()):
        before = previous["country_codes"].get(code, empty)
        after = current.get(code, empty)
        event_id = f"{serial}-{code}"
        kinds = kinds_of_change(before, after)
        if not kinds or event_id in known:
            continue
        event = {
            "id": event_id,
            "country_code": code,
            "kinds": kinds,
            "label": "routine",
            "rules": [],
            "last_seen_before": previous["checked_at"],
            "first_seen": now.strftime(TIME_FORMAT),
            "serial_before": previous["serial"],
            "serial_after": serial,
            "before": before,
            "after": after,
        }
        if fully_replaced(before, after):
            add_rule(event, "full replacement")
        earlier = find_reversed(event, history, now)
        if earlier:
            add_rule(event, "quick reversal")
            add_rule(earlier, "quick reversal")
            event["reverses"] = earlier["id"]
            earlier["reversed_by"] = event["id"]
            updated.append(earlier)
        new.append(event)
    return new, updated


def handler(event, context):
    storage = Storage()
    now = datetime.now(timezone.utc)
    checked_at, today = now.strftime(TIME_FORMAT), now.strftime("%Y-%m-%d")

    raw = download()
    serial, current = parse(raw)
    previous = storage.read("latest.json", None)
    new = []
    status = "ok"

    if previous is None:
        status = "first check"
    elif serial < previous["serial"]:
        status = "older copy ignored"
    else:
        missing = previous["country_codes"].keys() - current.keys()
        if len(missing) > MAX_MISSING:
            raise RuntimeError(f"{len(missing)} country codes are missing, so nothing was saved")
        if current != previous["country_codes"]:
            # Download it again before recording a change, in case the first copy was bad.
            time.sleep(CONFIRM_SECONDS)
            if parse(download()) != (serial, current):
                raise RuntimeError("Two downloads didn't match, so nothing was saved")
            history = storage.read("changes.json", [])
            new, updated = compare(previous, serial, current, history, now)
            storage.write(f"raw/{serial}.zone.gz", gzip.compress(raw), "application/gzip")
            for item in new + updated:
                storage.write(f"events/{item['id']}.json", item)
            storage.write("changes.json", history + new)

    checks = storage.read(f"checks/{today}.json", [])
    if status != "older copy ignored":
        if not checks:
            storage.write(f"raw/{serial}.zone.gz", gzip.compress(raw), "application/gzip")
            storage.write(
                f"snapshots/{today}.json",
                {"checked_at": checked_at, "serial": serial, "country_codes": current},
            )
        # Written after the events, so a run that fails partway finds the same changes next time.
        storage.write(
            "latest.json",
            {"checked_at": checked_at, "serial": serial, "country_codes": current},
        )
    checks.append({"checked_at": checked_at, "serial": serial, "status": status, "changes": len(new)})
    storage.write(f"checks/{today}.json", checks)

    summary = {
        "saved": True,
        "status": status,
        "serial": serial,
        "country_codes": len(current),
        "changes": len(new),
        "suspicious": sum(item["label"] == "suspicious" for item in new),
    }
    print(json.dumps(summary))
    return summary


if __name__ == "__main__":
    handler({}, None)
