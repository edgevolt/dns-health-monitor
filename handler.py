import json
import os
import re
import subprocess
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path

SERVERS_FILE = Path(__file__).with_name("servers.txt")
WORKERS = 3
RECHECKS = 2
RECHECK_PAUSE_SECONDS = 3
RECHECK_WORKERS = 10
KEEP_DAYS = 7


def load_servers():
    servers = []
    for line in SERVERS_FILE.read_text().splitlines():
        if "|" in line:
            provider, category, nameserver, ip = line.split("|")
            servers.append(
                {
                    "provider": provider,
                    "category": category,
                    "nameserver": nameserver,
                    "ip": ip,
                }
            )
    return servers


def check(server):
    result = subprocess.run(
        ["dig", "-u", f"@{server['ip']}", "example.com", "+noall", "+stats", "+time=2", "+tries=1"],
        capture_output=True,
        text=True,
    )
    match = re.search(r"Query time: (\d+) usec", result.stdout)
    if match:
        return {**server, "state": "UP", "latency_ms": round(int(match.group(1)) / 1000)}
    return {**server, "state": "DOWN"}


def check_all(servers):
    """Check every server, then try the silent ones again, since a single lost packet isn't an outage."""
    with ThreadPoolExecutor(max_workers=WORKERS) as pool:
        results = list(pool.map(check, servers))

    recovered = 0
    for _ in range(RECHECKS):
        silent = [index for index, result in enumerate(results) if result["state"] == "DOWN"]
        if not silent:
            break
        time.sleep(RECHECK_PAUSE_SECONDS)
        with ThreadPoolExecutor(max_workers=RECHECK_WORKERS) as pool:
            again = pool.map(check, [servers[index] for index in silent])
            for index, result in zip(silent, again):
                results[index] = result
                recovered += result["state"] == "UP"
    return results, recovered


def save(results, now):
    import boto3

    checked_at = now.strftime("%Y-%m-%dT%H:%M:%SZ")
    expires_at = int(now.timestamp()) + KEEP_DAYS * 86400
    table = boto3.resource("dynamodb").Table(os.environ["TABLE_NAME"])
    with table.batch_writer() as batch:
        for result in results:
            batch.put_item(
                Item={
                    **result,
                    "day": checked_at[:10],
                    "run_server": f"{checked_at}#{result['ip']}",
                    "checked_at": checked_at,
                    "expires_at": expires_at,
                }
            )


def handler(event, context):
    now = datetime.now(timezone.utc)
    started = time.monotonic()
    results, recovered = check_all(load_servers())

    up = sum(result["state"] == "UP" for result in results)
    if up == 0:
        raise RuntimeError("No server answered, so nothing was saved")

    if "TABLE_NAME" in os.environ:
        save(results, now)

    summary = {
        "checked": len(results),
        "up": up,
        "down": len(results) - up,
        "answered_on_recheck": recovered,
        "seconds": round(time.monotonic() - started, 1),
        "saved": "TABLE_NAME" in os.environ,
    }
    print(json.dumps(summary))
    return summary


if __name__ == "__main__":
    handler({}, None)
