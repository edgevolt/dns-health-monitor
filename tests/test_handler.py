import unittest
from collections import Counter
from unittest import mock

import handler


class RecheckTest(unittest.TestCase):
    def run_checks(self, lost):
        """lost says how many of each server's first tries get no answer."""
        self.tries = Counter()

        def check(server):
            self.tries[server["ip"]] += 1
            if self.tries[server["ip"]] <= lost[server["ip"]]:
                return {**server, "state": "DOWN"}
            return {**server, "state": "UP", "latency_ms": 5}

        with mock.patch.object(handler, "check", check), mock.patch.object(handler, "RECHECK_PAUSE_SECONDS", 0):
            results, recovered = handler.check_all([{"ip": ip} for ip in lost])
        self.assertEqual([result["ip"] for result in results], list(lost))
        return [result["state"] for result in results], recovered

    def test_lost_packets_are_not_an_outage(self):
        self.assertEqual(self.run_checks({"a": 0, "b": 1, "c": 2}), (["UP", "UP", "UP"], 2))
        self.assertEqual(self.tries["a"], 1)

    def test_down_after_three_tries(self):
        self.assertEqual(self.run_checks({"a": 9, "b": 0}), (["DOWN", "UP"], 0))
        self.assertEqual(self.tries["a"], 3)


if __name__ == "__main__":
    unittest.main()
