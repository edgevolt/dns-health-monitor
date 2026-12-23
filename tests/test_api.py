import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock
from xml.etree import ElementTree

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
        (self.folder / name).parent.mkdir(exist_ok=True)
        (self.folder / name).write_text(json.dumps(value))

    def event(self, path):
        """What API Gateway sends for a path."""
        if path.startswith("/feeds/"):
            return {"routeKey": "GET /feeds/{file}", "pathParameters": {"file": path.removeprefix("/feeds/")}}
        return {"routeKey": f"GET {path}"}

    def get(self, route=None):
        response = api.handler(self.event(route) if route else {}, None)
        self.assertEqual(response["statusCode"], 200)
        return response["body"] if route and route.endswith(".xml") else json.loads(response["body"])

    def test_no_changes_yet(self):
        self.write("latest.json", LATEST)
        self.assertEqual(self.get("/country-codes"), {"notice": api.NOTICE, **LATEST, "changes": []})

    def test_changes_are_included(self):
        self.write("latest.json", LATEST)
        self.write("changes.json", [{"id": "1-gh"}])
        self.assertEqual(self.get("/country-codes")["changes"], [{"id": "1-gh"}])

    def test_no_records_is_an_error(self):
        with self.assertRaises(RuntimeError):
            api.handler(self.event("/country-codes"), None)

    def test_each_route_has_its_own_cache(self):
        self.write("latest.json", LATEST)
        with mock.patch.object(api, "recent_results", return_value={}):
            self.assertEqual(self.get("/dns-health"), {"checked_at": None, "servers": []})
            self.assertIn("country_codes", self.get("/country-codes"))
            self.assertIn("servers", self.get())

    def test_names_leave_out_internal_fields(self):
        state = {"country_code": "gh", "category": "Bank", "servers": {}, "site": [], "seen": "x"}
        self.write("names/latest.json", {"checked_at": "x", "names": {"bank.gh": {**state, "variants": []}}})
        self.assertEqual(self.get("/names")["names"], {"bank.gh": state})

    def test_feeds(self):
        change = {"country_code": "gh", "kinds": ["name servers"], "rules": [], "first_seen": "2099-01-01T00:00:00Z"}
        self.write("changes.json", [{**change, "id": "1-gh", "label": "routine"}])
        self.write("name-changes.json", [{**change, "id": "2-a<b.gh", "name": "a<b.gh", "label": "suspicious"}])
        everything = ElementTree.fromstring(self.get("/feeds/all.xml"))
        self.assertEqual(len(everything.findall("channel/item")), 3)
        titles = [item["title"] for item in self.get("/feeds/suspicious.json")["items"]]
        self.assertEqual(titles, ["a<b.gh: name servers changed (suspicious)", "Monthly test: this feed is working"])

    def test_unknown_path(self):
        self.assertEqual(api.handler(self.event("/feeds/other"), None)["statusCode"], 404)


if __name__ == "__main__":
    unittest.main()
