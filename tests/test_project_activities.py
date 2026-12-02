import os
import sys
import tempfile
import unittest
import uuid

# Import the Flask app while the working directory is temporary so its
# import-time init_db() never creates a database inside the repository.
REPOSITORY_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TEST_ROOT = tempfile.TemporaryDirectory()
ORIGINAL_CWD = os.getcwd()
sys.path.insert(0, REPOSITORY_ROOT)
os.chdir(TEST_ROOT.name)
import app as app_module
os.chdir(ORIGINAL_CWD)


class ProjectActivityApiTests(unittest.TestCase):
    def setUp(self):
        app_module.DB_NAME = os.path.join(TEST_ROOT.name, f"{uuid.uuid4().hex}.sqlite")
        app_module.init_db()
        app_module.app.config["TESTING"] = True
        self.client = app_module.app.test_client()

    def test_activity_is_appended_and_retrievable(self):
        payload = {
            "activity_id": "act_test_001",
            "project_id": "proj_test_001",
            "activity_type": "follow_up_recorded",
            "payload": {
                "note": "Reminder sent to Presales",
                "next_follow_up_at": "2026-12-05"
            }
        }

        created = self.client.post("/api/presourcing/activities", json=payload)
        self.assertEqual(created.status_code, 201)
        self.assertEqual(created.get_json()["activity"]["activity_id"], "act_test_001")

        fetched = self.client.get(
            "/api/presourcing/activities",
            query_string={"project_id": "proj_test_001"}
        )
        self.assertEqual(fetched.status_code, 200)
        activities = fetched.get_json()["activities"]
        self.assertEqual(len(activities), 1)
        self.assertEqual(activities[0]["payload"]["note"], "Reminder sent to Presales")

    def test_duplicate_activity_id_is_idempotent(self):
        payload = {
            "activity_id": "act_duplicate",
            "project_id": "proj_test_002",
            "activity_type": "status_changed",
            "payload": {"from": "ongoing", "to": "no_update"}
        }

        first = self.client.post("/api/presourcing/activities", json=payload)
        second = self.client.post("/api/presourcing/activities", json=payload)
        self.assertEqual(first.status_code, 201)
        self.assertEqual(second.status_code, 201)

        fetched = self.client.get(
            "/api/presourcing/activities",
            query_string={"project_id": "proj_test_002"}
        )
        self.assertEqual(len(fetched.get_json()["activities"]), 1)

    def test_activity_payload_must_be_an_object(self):
        response = self.client.post(
            "/api/presourcing/activities",
            json={
                "project_id": "proj_test_003",
                "activity_type": "follow_up_recorded",
                "payload": ["not", "an", "object"]
            }
        )
        self.assertEqual(response.status_code, 400)

    def test_non_object_request_bodies_return_400(self):
        bad_activity = self.client.post(
            "/api/presourcing/activities",
            json=["not", "an", "object"]
        )
        bad_dashboard = self.client.post(
            "/api/presourcing",
            json=["not", "an", "object"]
        )
        empty_list_payload = self.client.post(
            "/api/presourcing/activities",
            json={
                "project_id": "proj_test_004",
                "activity_type": "follow_up_recorded",
                "payload": []
            }
        )
        self.assertEqual(bad_activity.status_code, 400)
        self.assertEqual(bad_dashboard.status_code, 400)
        self.assertEqual(empty_list_payload.status_code, 400)

    def test_legacy_dashboard_json_api_remains_compatible(self):
        payload = {
            "projects": [{
                "id": "proj_legacy",
                "name": "Legacy project",
                "status": "no_update",
                "waiting": {"stage": "after_rfi", "waitingFor": "presales"}
            }],
            "team": ["Presource A"]
        }

        saved = self.client.post("/api/presourcing", json=payload)
        self.assertEqual(saved.status_code, 200)
        loaded = self.client.get("/api/presourcing")
        self.assertEqual(loaded.status_code, 200)
        self.assertEqual(loaded.get_json(), payload)


if __name__ == "__main__":
    unittest.main()
