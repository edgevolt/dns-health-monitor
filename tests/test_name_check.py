import json
import os
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest import mock

import name_check

NOW = datetime(2026, 12, 23, 21, 0, tzinfo=timezone.utc)
COUNTRY_CODES = {
    code: {"servers": {f"{letter}.nic.{code}": [f"192.0.2.{number}{index}"] for index, letter in enumerate("ab")}}
    for number, code in enumerate(("gh", "sl", "as", "ug", "ph", "ke"), start=1)
}
GOOGLE = ("ns1.google.com", "ns2.google.com")
REFERRAL = """
;; ->>HEADER<<- opcode: QUERY, status: NOERROR, id: 1
;; flags: qr; QUERY: 1, ANSWER: 0, AUTHORITY: 1, ADDITIONAL: 1

;; QUESTION SECTION:
;Google.com.gh.\t\t\tIN\tNS

;; AUTHORITY SECTION:
com.gh.\t\t60\tIN\tNS\tNS.Example.
"""


def info(name, category="Bank"):
    return {"country_code": name.rsplit(".", 1)[1], "category": category}


class ReplyTest(unittest.TestCase):
    def test_referral_to_a_closer_zone(self):
        reply = name_check.parse(REFERRAL)["google.com.gh"]
        self.assertEqual(name_check.read(reply, "google.com.gh"), ("ask", ("com.gh", ("ns.example",))))

    def test_referral_to_the_name_itself(self):
        reply = name_check.parse(REFERRAL.replace("com.gh.\t\t60", "google.com.gh.\t60"))["google.com.gh"]
        self.assertEqual(name_check.read(reply, "google.com.gh"), ("servers", ("ns.example",)))

    def test_refusal_is_not_an_answer(self):
        reply = name_check.parse(REFERRAL.replace("NOERROR", "REFUSED"))["google.com.gh"]
        self.assertEqual(name_check.read(reply, "google.com.gh"), (None, None))

    def test_upward_referral_is_not_an_answer(self):
        reply = name_check.parse(REFERRAL.replace("com.gh.\t\t60", "gh.\t\t60"))["google.com.gh"]
        self.assertEqual(name_check.read(reply, "google.com.gh"), (None, None))

    def test_name_list(self):
        names = name_check.load_names()
        self.assertGreater(len(names), 1000)
        self.assertTrue(all(name.endswith("." + item["country_code"]) for name, item in names.items()))


class NameCheckTest(unittest.TestCase):
    """Runs the checks against made-up servers. self.zone holds each name's servers."""

    def setUp(self):
        self.names = {"google.com.gh": info("google.com.gh", "Google"), "bank.gh": info("bank.gh"), "tax.gh": info("tax.gh")}
        self.zone = {"google.com.gh": GOOGLE, "bank.gh": ("ns1.bank.test",), "tax.gh": ("ns1.tax.test",)}
        self.other = {}
        self.silent = set()
        self.now = NOW
        self.history = []
        self.previous = {"names": {}, "unsettled": []}
        for patch in (
            mock.patch.object(name_check, "ask", self.ask),
            mock.patch.object(name_check, "resolve", lambda host: [f"address of {host}"]),
        ):
            patch.start()
            self.addCleanup(patch.stop)

    def ask(self, address, names, kind="NS"):
        """Servers ending in 1 use self.other where it has the name."""
        if address in self.silent:
            return {}
        zone = {**self.zone, **self.other} if address.endswith("1") else self.zone
        return {
            name: {
                "status": "NOERROR",
                "ANSWER": [],
                "AUTHORITY": [(name, "NS", host) for host in zone[name]],
                "text": f"{address} says {zone[name]}",
            }
            for name in names
            if name in zone
        }

    def run_check(self, later=timedelta(minutes=15)):
        current, changed, unsettled, unanswered, self.evidence = name_check.check(
            self.previous, self.names, COUNTRY_CODES, self.now
        )
        new, _ = name_check.make_events(self.previous, changed, self.history, self.now)
        self.history += new
        self.previous = {"names": current, "unsettled": unsettled}
        self.now += later
        self.unanswered = unanswered
        return {event["name"]: event["rules"] for event in new}

    def test_nothing_changes(self):
        self.assertEqual([self.run_check() for _ in range(3)], [{}, {}, {}])

    def test_brand_leaves_home_and_returns(self):
        self.run_check()
        self.zone["google.com.gh"] = ("ns1.unknown.test",)
        self.assertEqual(self.run_check(), {"google.com.gh": ["brand leaves home", "full replacement"]})
        self.assertEqual(len(self.evidence["google.com.gh"]), 2)
        self.zone["google.com.gh"] = GOOGLE
        self.assertEqual(self.run_check(), {"google.com.gh": ["quick reversal"]})
        self.assertIn("quick reversal", self.history[0]["rules"])
        self.assertEqual(self.history[0]["reversed_by"], self.history[1]["id"])

    def test_brand_using_its_own_other_servers_is_routine(self):
        self.names["google.sl"] = info("google.sl", "Google")
        self.zone["google.sl"] = ("ns1.googledomains.com",)
        self.run_check()
        self.zone["google.com.gh"] = self.zone["google.sl"]
        self.assertEqual(self.run_check(), {"google.com.gh": []})

    def test_wide_brand_move_is_routine(self):
        names = [f"google.{code}" for code in COUNTRY_CODES]
        self.names.update({name: info(name, "Google") for name in names})
        self.zone.update(dict.fromkeys(names, GOOGLE))
        self.run_check()
        self.zone.update(dict.fromkeys(names, ("ns1.new-google.test",)))
        self.assertEqual(self.run_check(), {name: [] for name in names})

    def test_moving_together(self):
        self.run_check()
        self.zone["bank.gh"] = ("ns1.bank.test", "ns1.unknown.test")
        self.assertEqual(self.run_check(timedelta(hours=2)), {"bank.gh": []})
        self.zone["tax.gh"] = ("ns1.tax.test", "ns1.unknown.test")
        self.assertEqual(self.run_check(), {"tax.gh": ["moving together"]})
        self.assertEqual(self.history[0]["label"], "suspicious")

    def test_disagreement_waits_for_one_more_check(self):
        self.run_check()
        self.other["bank.gh"] = ("ns1.unknown.test",)
        found = [self.run_check() for _ in range(4)]
        self.assertEqual([len(events) for events in found if events], [1])
        self.assertTrue(self.history[0]["servers_disagree"])
        self.assertEqual(len(self.history[0]["after"]["servers"]), 2)

    def test_silent_server_is_not_a_change(self):
        self.other["bank.gh"] = ("ns1.other.test",)
        self.run_check()
        self.silent = {"192.0.2.11"}
        self.assertEqual([self.run_check(), self.run_check()], [{}, {}])

    def test_no_answer_keeps_the_last_record(self):
        self.run_check()
        seen = self.previous["names"]["bank.gh"]["seen"]
        del self.zone["bank.gh"]
        self.assertEqual(self.run_check(), {})
        self.assertEqual(self.unanswered, ["bank.gh"])
        self.assertEqual(self.previous["names"]["bank.gh"]["seen"], seen)

    def test_saved_files(self):
        with tempfile.TemporaryDirectory() as folder:
            environment = {key: value for key, value in os.environ.items() if key not in ("BUCKET_NAME", "SSLMATE_KEY")}
            with (
                mock.patch.dict(os.environ, {**environment, "DATA_DIR": folder}, clear=True),
                mock.patch.object(name_check, "load_names", lambda: self.names),
            ):
                (Path(folder) / "latest.json").write_text(json.dumps({"country_codes": COUNTRY_CODES}))
                self.assertEqual(name_check.handler({}, None)["status"], "first check")
                self.zone["bank.gh"] = ("ns1.unknown.test",)
                self.assertEqual(name_check.handler({}, None)["suspicious"], 1)
                change = json.loads((Path(folder) / "name-changes.json").read_text())[0]
                saved = json.loads((Path(folder) / "events" / f"{change['id']}.json").read_text())
                self.assertEqual(len(saved["answers"]), 2)
                self.zone.clear()
                with self.assertRaises(RuntimeError):
                    name_check.handler({}, None)


if __name__ == "__main__":
    unittest.main()
