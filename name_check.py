"""Ask each country code's own DNS servers who runs a list of well-known names, and record changes."""

import json
import re
import socket
import subprocess
import traceback
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path

import certificates
from zone_check import REVERSAL_DAYS, TIME_FORMAT, Storage, add_rule, fully_replaced

NAMES_FILE = Path(__file__).with_name("names.txt")
WORKERS = 40
PORT = 53
ATTEMPTS = 3
MAX_REFERRALS = 3
TOGETHER_HOURS = 24
# A brand changing its servers in this many country codes at once is doing it on purpose.
WIDE_MOVE = 5

BRANDS = {
    "Google": "google",
    "YouTube": "google",
    "Microsoft": "microsoft",
    "Amazon": "amazon",
    "Facebook": "facebook",
    "Apple": "apple",
    "PayPal": "paypal",
}


def load_names():
    names = {}
    for line in NAMES_FILE.read_text().splitlines():
        if "|" in line:
            code, category, name = line.split("|")
            names[name] = {"country_code": code, "category": category}
    return names


# Asking the servers


def parse(output):
    """Split dig's output into one reply for each name asked about."""
    replies = {}
    for text in output.split(";; ->>HEADER<<-")[1:]:
        status = re.search(r"status: (\w+)", text)
        question = re.search(r"^;(\S+)\.\s+IN\s+\w+$", text, re.MULTILINE)
        if not status or not question:
            continue
        reply = {"status": status[1], "ANSWER": [], "AUTHORITY": [], "text": text.strip()}
        section = None
        for line in text.splitlines():
            heading = re.match(r";; (\w+) SECTION:", line)
            if heading:
                section = heading[1]
            elif line and not line.startswith(";") and section in reply:
                owner, _, _, kind, value = line.split(None, 4)
                reply[section].append((owner.lower().rstrip("."), kind, value.lower().rstrip(".")))
        replies[question[1].lower()] = reply
    return replies


def ask(address, names, kind="NS"):
    command = ["dig", "-r", f"@{address}", "-p", str(PORT), "+norecurse", "+time=2", "+tries=1"]
    command += ["+noall", "+comments", "+question", "+answer", "+authority"]
    for name in names:
        command += [f"{name}.", kind]
    # One silent server can use up 2 seconds for each name.
    try:
        result = subprocess.run(command, capture_output=True, text=True, errors="replace", timeout=10 + 3 * len(names))
    except subprocess.TimeoutExpired:
        return {}
    return parse(result.stdout)


def ask_many(pool, questions, kind="NS"):
    """Send each server its questions in one go. Takes and returns (address, name) pairs."""
    batches = defaultdict(list)
    for address, name in questions:
        batches[address].append(name)
    replies = pool.map(lambda item: ask(item[0], item[1], kind), batches.items())
    return {
        (address, name): reply
        for address, found in zip(batches, replies)
        for name, reply in found.items()
    }


def read(reply, name):
    """Work out what a reply says: the name's servers, a closer zone to ask, or nothing useful."""
    if reply is None or reply["status"] not in ("NOERROR", "NXDOMAIN"):
        return None, None
    if reply["status"] == "NXDOMAIN":
        return "missing", ()
    for section in ("ANSWER", "AUTHORITY"):
        servers = sorted({value for owner, kind, value in reply[section] if kind == "NS" and owner == name})
        if servers:
            return "servers", tuple(servers)
    closer = {
        (owner, value)
        for owner, kind, value in reply["AUTHORITY"]
        if kind == "NS" and "." in owner and name.endswith(f".{owner}")
    }
    if closer:
        zone = max(owner for owner, _ in closer)
        return "ask", (zone, tuple(sorted(value for owner, value in closer if owner == zone)))
    if any(kind == "SOA" for _, kind, _ in reply["AUTHORITY"]):
        return "inside", ()
    return None, None


def resolve(host):
    try:
        found = socket.getaddrinfo(host, 53, type=socket.SOCK_DGRAM)
    except OSError:
        return []
    return sorted({entry[4][0] for entry in found})


def is_ipv4(address):
    return ":" not in address


class Lookup:
    """One run's questions. Remembers which servers to ask about each name."""

    def __init__(self, pool, country_codes, turn):
        self.pool = pool
        self.turn = turn
        self.addresses = {}
        self.country_servers = {
            code: [address for host in state["servers"].values() for address in host if is_ipv4(address)]
            for code, state in country_codes.items()
        }
        self.servers = {}
        self.answered_by = {}

    def resolve_all(self, hosts):
        new = sorted(set(hosts) - self.addresses.keys())
        self.addresses.update(zip(new, self.pool.map(resolve, new)))

    def ask_one(self, names):
        """Ask one server about each name, taking turns, and follow referrals to closer zones."""
        for name, info in names.items():
            self.servers[name] = self.country_servers.get(info["country_code"], [])
        found, waiting = {}, dict.fromkeys(names, 0)
        tried, referrals = defaultdict(int), defaultdict(int)
        while waiting:
            questions = {}
            for name in list(waiting):
                servers = self.servers[name]
                if tried[name] >= min(ATTEMPTS, len(servers)):
                    del waiting[name]
                    continue
                questions[name] = servers[(self.turn + tried[name]) % len(servers)]
                tried[name] += 1
            replies = ask_many(self.pool, [(address, name) for name, address in questions.items()])
            referred = {}
            for name, address in questions.items():
                kind, value = read(replies.get((address, name)), name)
                if kind == "ask" and referrals[name] < MAX_REFERRALS:
                    referred[name] = value[1]
                elif kind and kind != "ask":
                    found[name] = (kind, value)
                    self.answered_by[name] = address
                    del waiting[name]
            self.resolve_all(host for hosts in referred.values() for host in hosts)
            for name, hosts in referred.items():
                closer = [address for host in hosts for address in self.addresses[host] if is_ipv4(address)]
                if closer:
                    self.servers[name] = closer
                    referrals[name] += 1
                    tried[name] = 0
        return self.add_sites(found)

    def ask_all(self, names):
        """Ask every server about each name. Returns each one's readings and raw answers."""
        questions = [(address, name) for name in names for address in dict.fromkeys(self.servers[name])]
        replies = ask_many(self.pool, questions)
        readings, evidence = defaultdict(dict), defaultdict(dict)
        for (address, name), reply in replies.items():
            kind, value = read(reply, name)
            evidence[name][address] = reply["text"]
            if kind and kind != "ask":
                readings[name][address] = (kind, value)
        inside = [(address, name) for name in readings for address, (kind, _) in readings[name].items() if kind == "inside"]
        sites = ask_many(self.pool, inside, "A")
        for address, name in inside:
            reply = sites.get((address, name))
            if reply is None:
                del readings[name][address]
                continue
            readings[name][address] = ("inside", site_addresses(reply))
            evidence[name][address] += "\n\n" + reply["text"]
        return readings, evidence

    def add_sites(self, found):
        """A name without its own servers is run by the zone above it, so look up its address there."""
        inside = [(self.answered_by[name], name) for name, (kind, _) in found.items() if kind == "inside"]
        replies = ask_many(self.pool, inside, "A")
        for address, name in inside:
            reply = replies.get((address, name))
            if reply is None:
                del found[name]
            else:
                found[name] = ("inside", site_addresses(reply))
        return found


def site_addresses(reply):
    return tuple(sorted({value for _, kind, value in reply["ANSWER"] if kind in ("A", "CNAME")}))


# Comparing with the last run


def combine(readings, addresses):
    """Turn the servers' answers into one record. They usually all say the same."""
    variants = sorted(set(readings.values()))
    hosts = sorted({host for kind, value in variants if kind == "servers" for host in value})
    return {
        "servers": {host: addresses.get(host, []) for host in hosts},
        "site": sorted({address for kind, value in variants if kind == "inside" for address in value}),
        "variants": [[kind, list(value)] for kind, value in variants],
        "said_by": {address: variants.index(value) for address, value in readings.items()} if len(variants) > 1 else {},
    }


def same(before, after):
    return before["servers"].keys() == after["servers"].keys() and before["site"] == after["site"]


def missing_voice(before, readings):
    """Whether a server that disagreed with the others last time didn't answer this time."""
    now = {json.dumps(value) for value in readings.values()}
    return any(
        address not in readings and json.dumps(before["variants"][index]) not in now
        for address, index in before["said_by"].items()
    )


def kinds_of_change(before, after):
    kinds = []
    if before["servers"].keys() != after["servers"].keys():
        kinds.append("name servers")
    if before["site"] != after["site"]:
        kinds.append("addresses")
    return kinds


def moved_to(event):
    before, after = event["before"], event["after"]
    return (after["servers"].keys() - before["servers"].keys()) | (set(after["site"]) - set(before["site"]))


def owner(event):
    return BRANDS.get(event["category"], event["name"])


def make_events(previous, changed, history, now):
    """Return an event for each changed name, plus earlier events whose label they change."""
    week_ago = (now - timedelta(days=REVERSAL_DAYS)).strftime(TIME_FORMAT)
    day_ago = (now - timedelta(hours=TOGETHER_HOURS)).strftime(TIME_FORMAT)
    known_hosts = defaultdict(set)
    for state in previous["names"].values():
        known_hosts[BRANDS.get(state["category"])].update(state["servers"])
    for event in history:
        known_hosts[BRANDS.get(event["category"])].update(event["before"]["servers"])

    # Servers from a recent suspicious change don't count as the brand's own.
    doubtful = defaultdict(set)
    for event in history:
        if "brand leaves home" in event["rules"] and event["first_seen"] >= week_ago:
            doubtful[BRANDS.get(event["category"])] |= moved_to(event)

    new, updated = [], {}
    for name, after in sorted(changed.items()):
        before = previous["names"][name]
        new.append(
            {
                "id": f"{now:%Y%m%dT%H%MZ}-{name}",
                "name": name,
                "country_code": after["country_code"],
                "category": after["category"],
                "kinds": kinds_of_change(before, after),
                "label": "routine",
                "rules": [],
                "last_seen_before": before["seen"],
                "first_seen": now.strftime(TIME_FORMAT),
                "before": {"servers": before["servers"], "site": before["site"]},
                "after": {"servers": after["servers"], "site": after["site"]},
                "servers_disagree": len(after["variants"]) > 1,
            }
        )

    reach = defaultdict(set)
    for event in new:
        for target in moved_to(event):
            reach[owner(event), target].add(event["country_code"])

    for event in new:
        hosts = event["after"]["servers"].keys()
        brand = BRANDS.get(event["category"])
        known = known_hosts[brand] - doubtful[brand]
        wide = any(len(reach[owner(event), target]) >= WIDE_MOVE for target in moved_to(event))
        if brand and hosts - known and not wide:
            add_rule(event, "brand leaves home")
        if fully_replaced(event["before"], event["after"]) and not (brand and (wide or hosts <= known)):
            add_rule(event, "full replacement")

        for other in [earlier for earlier in history if earlier["first_seen"] >= day_ago] + new:
            if (
                other["country_code"] == event["country_code"]
                and owner(other) != owner(event)
                and moved_to(other) & moved_to(event)
            ):
                add_rule(event, "moving together")
                if other not in new and "moving together" not in other["rules"]:
                    add_rule(other, "moving together")
                    updated[other["id"]] = other

        for earlier in reversed(history):
            if (
                earlier["name"] == event["name"]
                and earlier["first_seen"] >= week_ago
                and same(earlier["before"], event["after"])
            ):
                add_rule(event, "quick reversal")
                add_rule(earlier, "quick reversal")
                event["reverses"] = earlier["id"]
                earlier["reversed_by"] = event["id"]
                updated[earlier["id"]] = earlier
                break
    return new, list(updated.values())


def check(previous, names, country_codes, now):
    """Ask about every name. Returns the new records, the changed ones, and the raw answers."""
    checked_at = now.strftime(TIME_FORMAT)
    old = {name: previous["names"][name] for name in names if name in previous["names"]}
    unsettled = set(previous["unsettled"])
    with ThreadPoolExecutor(max_workers=WORKERS) as pool:
        lookup = Lookup(pool, country_codes, int(now.timestamp() // 900))
        for state in old.values():
            lookup.addresses.update({host: found for host, found in state["servers"].items() if found})
        answers = lookup.ask_one(names)

        def settled(name):
            variants = old[name]["variants"] if name in old else []
            kind, value = answers[name]
            return len(variants) == 1 and name not in unsettled and [kind, list(value)] == variants[0]

        # Any surprise, and any name seen for the first time, gets a second look from every server.
        readings, evidence = lookup.ask_all([name for name in answers if not settled(name)])
        lookup.resolve_all(
            host for found in readings.values() for kind, value in found.values() if kind == "servers" for host in value
        )

    current, changed, still_unsettled = {}, {}, []
    for name, info in names.items():
        state = old.get(name)
        if name in answers and settled(name):
            current[name] = {**state, **info, "seen": checked_at}
        elif not readings.get(name):
            if state:
                current[name] = {**state, **info}
        else:
            found = {**combine(readings[name], lookup.addresses), **info, "seen": checked_at}
            if state is None or same(state, found):
                current[name] = found
            elif all(item in state["variants"] for item in found["variants"]) and missing_voice(state, readings[name]):
                # Nothing new was said, and the server that disagreed before just didn't answer.
                current[name] = {**state, **info, "seen": checked_at}
            elif len(found["variants"]) > 1 and name not in unsettled:
                # The servers disagree. That may be a change still spreading, so look again next time.
                current[name] = state
                still_unsettled.append(name)
            else:
                current[name] = changed[name] = found
    unanswered = sorted(names.keys() - answers.keys())
    return current, changed, still_unsettled, unanswered, evidence


def handler(event, context):
    storage = Storage()
    now = datetime.now(timezone.utc)
    checked_at, today = now.strftime(TIME_FORMAT), now.strftime("%Y-%m-%d")

    zone = storage.read("latest.json", None)
    if zone is None:
        raise RuntimeError("Run zone_check.py first, because it finds each country code's servers")
    names = load_names()
    previous = storage.read("names/latest.json", {"names": {}, "unsettled": []})
    first = not previous["names"]

    current, changed, unsettled, unanswered, evidence = check(previous, names, zone["country_codes"], now)
    if len(unanswered) > len(names) / 2:
        raise RuntimeError(f"{len(unanswered)} of {len(names)} names got no answer, so nothing was saved")

    new = []
    if changed:
        history = storage.read("name-changes.json", [])
        new, updated = make_events(previous, changed, history, now)
        for item in new:
            storage.write(f"events/{item['id']}.json", {**item, "answers": evidence[item["name"]]})
        for item in updated:
            saved = storage.read(f"events/{item['id']}.json", {})
            storage.write(f"events/{item['id']}.json", {**saved, **item})
        storage.write("name-changes.json", history + new)

    latest = {"checked_at": checked_at, "names": current, "unsettled": unsettled}
    checks = storage.read(f"names/checks/{today}.json", [])
    if not checks:
        storage.write(f"names/snapshots/{today}.json", latest)
    storage.write("names/latest.json", latest)
    checks.append({"checked_at": checked_at, "changes": len(new), "unsettled": unsettled, "unanswered": unanswered})
    storage.write(f"names/checks/{today}.json", checks)

    summary = {
        "saved": True,
        "status": "first check" if first else "ok",
        "names": len(names),
        "answered": len(names) - len(unanswered),
        "unsettled": len(unsettled),
        "changes": len(new),
        "suspicious": sum(item["label"] == "suspicious" for item in new),
    }
    # The DNS records are already saved, so a problem with the certificate service can't lose them.
    try:
        summary["certificates"] = certificates.run(storage, names, now)
    except Exception as error:
        traceback.print_exc()
        summary["certificates"] = {"status": f"failed: {type(error).__name__}"}
    print(json.dumps(summary))
    return summary


if __name__ == "__main__":
    handler({}, None)
