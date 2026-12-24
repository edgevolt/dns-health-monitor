import json
import os
import tempfile
import unittest
import urllib.error
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest import mock

import certificates
from zone_check import TIME_FORMAT, Storage

NOW = datetime(2026, 12, 24, 12, 0, tzinfo=timezone.utc)


def issued(number, issuer, start):
    return {
        "id": str(number),
        "issuer": {"friendly_name": issuer},
        "not_before": start.isoformat(),
        "not_after": (start + timedelta(days=90)).isoformat(),
        "cert_sha256": f"{number:064}",
    }


def change(name, first_seen=NOW):
    return {
        "id": f"1-{name}",
        "name": name,
        "label": "routine",
        "rules": [],
        "last_seen_before": (first_seen - timedelta(minutes=15)).strftime(TIME_FORMAT),
        "first_seen": first_seen.strftime(TIME_FORMAT),
    }


class CertificatesTest(unittest.TestCase):
    """Runs lookups against a made-up service. self.issued holds each name's certificates."""

    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        environment = {key: value for key, value in os.environ.items() if key not in ("BUCKET_NAME", "SSLMATE_KEY_PARAMETER")}
        self.issued = {"bank.gh": [issued(1, "DigiCert", NOW - timedelta(days=30))]}
        self.asked = []
        for patch in (
            mock.patch.dict(os.environ, {**environment, "DATA_DIR": folder.name, "SSLMATE_KEY": "x"}, clear=True),
            mock.patch.object(certificates, "fetch", self.fetch),
            mock.patch.object(certificates, "PAUSE_SECONDS", 0),
        ):
            patch.start()
            self.addCleanup(patch.stop)

    def fetch(self, key, name, after):
        """Gives out one certificate at a time, then an empty list."""
        self.asked.append(name)
        found = [item for item in self.issued.get(name, []) if after is None or int(item["id"]) > int(after)]
        return found[:1], 0

    def run_lookups(self, names=("bank.gh",), changes=(), now=NOW):
        storage = Storage()
        if changes:
            storage.write("name-changes.json", list(changes))
        result = certificates.run(storage, names, now)
        return result, storage.read("name-changes.json", [])

    def test_new_issuer_after_a_change_is_flagged(self):
        self.issued["bank.gh"].append(issued(2, "Let's Encrypt", NOW - timedelta(minutes=55)))
        result, changes = self.run_lookups(changes=[change("bank.gh")])
        self.assertEqual(result["unexpected"], 1)
        self.assertEqual((changes[0]["label"], changes[0]["rules"]), ("suspicious", [certificates.RULE]))
        self.assertEqual([item["issuer"] for item in changes[0]["certificates"]], ["Let's Encrypt"])
        saved = json.loads((self.folder / "events" / "1-bank.gh.json").read_text())
        self.assertEqual(saved["label"], "suspicious")
        self.assertEqual(self.run_lookups()[0]["unexpected"], 0)

    def test_usual_issuer_is_routine(self):
        self.issued["bank.gh"].append(issued(2, "DigiCert", NOW))
        self.assertEqual(self.run_lookups(changes=[change("bank.gh")])[1][0]["label"], "routine")

    def test_no_earlier_certificate_is_not_flagged(self):
        self.issued["bank.gh"] = [issued(2, "Let's Encrypt", NOW)]
        self.assertEqual(self.run_lookups(changes=[change("bank.gh")])[1][0]["label"], "routine")

    def test_certificate_found_later_is_flagged(self):
        self.assertEqual(self.run_lookups(changes=[change("bank.gh")])[0]["unexpected"], 0)
        self.issued["bank.gh"].append(issued(2, "Let's Encrypt", NOW + timedelta(days=2)))
        self.assertEqual(self.run_lookups(now=NOW + timedelta(days=2))[0]["unexpected"], 1)

    def test_old_change_is_left_alone(self):
        self.issued["bank.gh"].append(issued(2, "Let's Encrypt", NOW))
        old = change("bank.gh", NOW - timedelta(days=8))
        self.assertEqual(self.run_lookups(changes=[old])[1][0]["label"], "routine")

    def test_changed_names_go_first_and_the_rest_take_turns(self):
        self.issued = {}
        names = [f"name{number}.gh" for number in range(40)]
        self.run_lookups(names, [change("name39.gh")])
        self.assertEqual(self.asked[0], "name39.gh")
        self.assertEqual(len(self.asked), certificates.LOOKUPS)
        self.run_lookups(names, now=NOW + timedelta(minutes=15))
        self.assertEqual(set(self.asked), set(names))

    def test_waits_as_long_as_the_service_asks(self):
        with mock.patch.object(certificates, "fetch", side_effect=lambda *_: ([], 3600)) as fetch:
            self.run_lookups()
            self.run_lookups(now=NOW + timedelta(minutes=15))
            self.assertEqual(fetch.call_count, 1)
            self.run_lookups(now=NOW + timedelta(minutes=60))
            self.assertEqual(fetch.call_count, 2)

    def test_stops_when_refused(self):
        with mock.patch.object(certificates, "fetch", side_effect=certificates.Stopped("SSLMate answered 429")) as fetch:
            self.assertEqual(self.run_lookups(["a.gh", "b.gh"])[0]["status"], "SSLMate answered 429")
            self.assertEqual(fetch.call_count, 1)

    def test_one_bad_name_does_not_block_the_others(self):
        def fetch(key, name, after):
            if name == "a.gh":
                raise urllib.error.HTTPError("", 400, "Bad request", None, None)
            return self.fetch(key, name, after)

        with mock.patch.object(certificates, "fetch", fetch):
            self.assertEqual(self.run_lookups(["a.gh", "bank.gh"])[0]["names"], 1)

    def test_no_key(self):
        with mock.patch.dict(os.environ):
            del os.environ["SSLMATE_KEY"]
            self.assertEqual(self.run_lookups()[0], {"status": "no key"})


if __name__ == "__main__":
    unittest.main()
