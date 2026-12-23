import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

# The API only needs boto3 in AWS, so these tests run without it.
fakes = {name: mock.MagicMock() for name in ("boto3", "boto3.dynamodb", "boto3.dynamodb.conditions")}
with mock.patch.dict(sys.modules, fakes), mock.patch.dict(os.environ, {"TABLE_NAME": "test"}):
    import api

LATEST = {"checked_at": "2026-12-23T20:25:33Z", "serial": 1, "country_codes": {"gh": {"servers": {}, "ds": []}}}


class ApiTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        environment = {key: value for key, value in os.environ.items() if key != "BUCKET_NAME"}
        patch = mock.patch.dict(os.environ, {**environment, "DATA_DIR": folder.name}, clear=True)
        patch.start()
        self.addCleanup(patch.stop)
        api.cache.clear()

    def write(self, name, value):
        (self.folder / name).write_text(json.dumps(value))

    def get(self, route=None):
        response = api.handler({"routeKey": route} if route else {}, None)
        self.assertEqual(response["statusCode"], 200)
        return json.loads(response["body"])

    def test_no_changes_yet(self):
        self.write("latest.json", LATEST)
        self.assertEqual(self.get("GET /country-codes"), {"notice": api.NOTICE, **LATEST, "changes": []})

    def test_changes_are_included(self):
        self.write("latest.json", LATEST)
        self.write("changes.json", [{"id": "1-gh"}])
        self.assertEqual(self.get("GET /country-codes")["changes"], [{"id": "1-gh"}])

    def test_no_records_is_an_error(self):
        with self.assertRaises(RuntimeError):
            api.handler({"routeKey": "GET /country-codes"}, None)

    def test_each_route_has_its_own_cache(self):
        self.write("latest.json", LATEST)
        with mock.patch.object(api, "recent_results", return_value={}):
            self.assertEqual(self.get("GET /dns-health"), {"checked_at": None, "servers": []})
            self.assertIn("country_codes", self.get("GET /country-codes"))
            self.assertIn("servers", self.get())


if __name__ == "__main__":
    unittest.main()
