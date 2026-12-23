import json
import os
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest import mock

import zone_check


def zone(serial, changes=None, missing=0):
    """Build a small root zone with 245 country codes, two servers each."""
    lines = [f".\t86400\tIN\tSOA\ta.example. b.example. {serial} 1800 900 604800 86400"]
    codes = [a + b for a in "abcdefghij" for b in "abcdefghijklmnopqrstuvwxyz"][: 245 - missing]
    for number, code in enumerate(codes):
        servers = {f"ns1.{code}.": f"192.0.2.{number}", f"ns2.{code}.": f"198.51.100.{number}"}
        ds = None
        if changes and code in changes:
            servers, ds = changes[code]
        for host, address in servers.items():
            lines.append(f"{code}.\t172800\tIN\tNS\t{host}")
            lines.append(f"{host}\t172800\tIN\t{'AAAA' if ':' in address else 'A'}\t{address}")
        if ds:
            lines.append(f"{code}.\t86400\tIN\tDS\t{ds}")
    return "\n".join(lines).encode()


MOVED = ({"ns1.new.": "203.0.113.1", "ns2.new.": "203.0.113.2"}, None)


class ZoneCheckTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        environment = {key: value for key, value in os.environ.items() if key != "BUCKET_NAME"}
        for patch in (
            mock.patch.dict(os.environ, {**environment, "DATA_DIR": folder.name}, clear=True),
            mock.patch.object(zone_check, "CONFIRM_SECONDS", 0),
            mock.patch("builtins.print"),
        ):
            patch.start()
            self.addCleanup(patch.stop)

    def run_check(self, *downloads, day=1):
        now = datetime(2026, 1, day, 12, tzinfo=timezone.utc)
        copies = list(downloads) if len(downloads) > 1 else [downloads[0], downloads[0]]
        with mock.patch.object(zone_check, "download", side_effect=copies):
            with mock.patch.object(zone_check, "datetime") as clock:
                clock.now.return_value = now
                return zone_check.handler({}, None)

    def read(self, key):
        return json.loads((self.folder / key).read_text())

    def test_first_check_saves_a_starting_point_and_no_changes(self):
        self.assertEqual(self.run_check(zone(1))["status"], "first check")
        self.assertEqual(len(self.read("latest.json")["country_codes"]), 245)
        self.assertFalse((self.folder / "changes.json").exists())
        self.assertTrue((self.folder / "raw/1.zone.gz").exists())
        self.assertTrue((self.folder / "snapshots/2026-01-01.json").exists())

    def test_full_replacement_is_suspicious(self):
        self.run_check(zone(1))
        self.assertEqual(self.run_check(zone(2, {"aa": MOVED}))["suspicious"], 1)
        event = self.read("events/2-aa.json")
        self.assertEqual(event["rules"], ["full replacement"])
        self.assertEqual(event["last_seen_before"], "2026-01-01T12:00:00Z")

    def test_rename_that_keeps_an_address_is_routine(self):
        self.run_check(zone(1))
        renamed = ({"ns1.new.": "192.0.2.0", "ns2.new.": "203.0.113.2"}, None)
        self.run_check(zone(2, {"aa": renamed}))
        self.assertEqual(self.read("changes.json")[0]["label"], "routine")

    def test_quick_reversal_marks_both_changes(self):
        added = {"ns1.aa.": "192.0.2.0", "ns2.aa.": "198.51.100.0", "ns3.aa.": "203.0.113.3"}
        self.run_check(zone(1))
        self.run_check(zone(2, {"aa": (added, None)}), day=2)
        self.assertEqual(self.read("changes.json")[0]["label"], "routine")
        self.run_check(zone(3), day=8)
        first, second = self.read("changes.json")
        self.assertEqual((first["rules"], second["rules"]), (["quick reversal"], ["quick reversal"]))
        self.assertEqual(self.read("events/2-aa.json")["reversed_by"], "3-aa")

    def test_slow_reversal_is_routine(self):
        added = {"ns1.aa.": "192.0.2.0", "ns2.aa.": "198.51.100.0", "ns3.aa.": "203.0.113.3"}
        self.run_check(zone(1))
        self.run_check(zone(2, {"aa": (added, None)}), day=2)
        self.run_check(zone(3), day=10)
        self.assertEqual({event["label"] for event in self.read("changes.json")}, {"routine"})

    def test_dnssec_change_is_its_own_kind(self):
        same = {"ns1.aa.": "192.0.2.0", "ns2.aa.": "198.51.100.0"}
        self.run_check(zone(1))
        self.run_check(zone(2, {"aa": (same, "12345 13 2 ABCDEF")}))
        event = self.read("changes.json")[0]
        self.assertEqual((event["kinds"], event["label"]), (["dnssec"], "routine"))

    def test_ipv6_spelling_is_not_a_change(self):
        long = {"ns1.aa.": "2001:db8:0:0:0:0:0:1"}
        short = {"ns1.aa.": "2001:db8::1"}
        self.run_check(zone(1, {"aa": (long, None)}))
        self.assertEqual(self.run_check(zone(2, {"aa": (short, None)}))["changes"], 0)

    def test_bad_downloads_save_nothing(self):
        self.run_check(zone(1))
        before = self.read("latest.json")
        for downloads in (
            (zone(2, missing=100),),
            (zone(2, missing=4),),
            (zone(2, {"aa": MOVED}), zone(2)),
        ):
            with self.assertRaises(RuntimeError):
                self.run_check(*downloads)
        self.assertEqual(self.read("latest.json"), before)
        self.assertFalse((self.folder / "changes.json").exists())

    def test_older_copy_is_ignored(self):
        self.run_check(zone(2, {"aa": MOVED}))
        self.assertEqual(self.run_check(zone(1))["status"], "older copy ignored")
        self.assertEqual(self.read("latest.json")["serial"], 2)

    def test_a_run_that_failed_partway_does_not_log_twice(self):
        self.run_check(zone(1))
        start = self.read("latest.json")
        self.run_check(zone(2, {"aa": MOVED}))
        (self.folder / "latest.json").write_text(json.dumps(start))
        self.run_check(zone(2, {"aa": MOVED}))
        self.assertEqual(len(self.read("changes.json")), 1)


if __name__ == "__main__":
    unittest.main()
