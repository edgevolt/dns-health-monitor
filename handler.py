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
    with ThreadPoolExecutor(max_workers=WORKERS) as pool:
        results = list(pool.map(check, load_servers()))

    up = sum(result["state"] == "UP" for result in results)
    if up == 0:
        raise RuntimeError("No server answered, so nothing was saved")

    if "TABLE_NAME" in os.environ:
        save(results, now)

    summary = {
        "checked": len(results),
        "up": up,
        "down": len(results) - up,
        "seconds": round(time.monotonic() - started, 1),
        "saved": "TABLE_NAME" in os.environ,
    }
    print(json.dumps(summary))
    return summary


if __name__ == "__main__":
    handler({}, None)
