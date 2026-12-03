import contextlib
import os
import unittest
from pathlib import Path

import psycopg2
from psycopg2.extras import RealDictCursor
from flask import Flask

from presourcing_workflow import register_presourcing_workflow_routes


TEST_DATABASE_URL = os.getenv("TEST_DATABASE_URL")


@unittest.skipUnless(TEST_DATABASE_URL, "TEST_DATABASE_URL is required for PostgreSQL integration tests")
class PresourcingWorkflowPostgresTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.connection = psycopg2.connect(TEST_DATABASE_URL)
        cls.connection.autocommit = True
        migration_path = (
            Path(__file__).resolve().parents[1]
            / "migrations"
            / "presourcing_db"
            / "project_workflow_no_update_migration.sql"
        )
        migration_sql = migration_path.read_text(encoding="utf-8")

        permissions_migration_path = (
            Path(__file__).resolve().parents[1]
            / "migrations"
            / "presourcing_db"
            / "project_workflow_runtime_permissions_migration.sql"
        )
        permissions_migration_sql = permissions_migration_path.read_text(encoding="utf-8")

        with cls.connection.cursor() as cursor:
            cursor.execute("SELECT 1 FROM pg_roles WHERE rolname = %s", ("presourcing_master",))
            if cursor.fetchone() is None:
                cursor.execute("CREATE ROLE presourcing_master NOLOGIN")
            cursor.execute(
                """
                DROP TABLE IF EXISTS public.project_status_history CASCADE;
                DROP TABLE IF EXISTS public.project_activities CASCADE;
                DROP TABLE IF EXISTS public.project_waiting_context CASCADE;
                DROP TABLE IF EXISTS public.projects CASCADE;

                CREATE TABLE public.projects (
                    id TEXT PRIMARY KEY,
                    status TEXT,
                    closed_at TEXT
                );
                GRANT SELECT, UPDATE ON public.projects TO presourcing_master;
                """
            )
            cursor.execute(migration_sql)
            # Simulate the legacy broad direct grants observed on the VPS;
            # the permission migration must narrow them back to least privilege.
            cursor.execute(
                """
                GRANT SELECT, INSERT, UPDATE, DELETE
                    ON TABLE public.project_status_history,
                              public.project_activities,
                              public.project_waiting_context
                    TO presourcing_master;
                """
            )
            cursor.execute(permissions_migration_sql)

        cls.app = Flask(__name__)
        cls.app.secret_key = "test-only-secret"

        @contextlib.contextmanager
        def get_db_connection():
            conn = psycopg2.connect(TEST_DATABASE_URL)
            try:
                # Exercise the routes using the same restricted role as the app,
                # not the PostgreSQL superuser that applies the migrations.
                with conn.cursor() as cursor:
                    cursor.execute("SET ROLE presourcing_master")
                yield conn
            finally:
                conn.close()

        register_presourcing_workflow_routes(
            cls.app,
            get_db_connection,
            lambda role: role == "admin",
        )
        cls.app.config.update(TESTING=True)
        cls.client = cls.app.test_client()

    @classmethod
    def tearDownClass(cls):
        cls.connection.close()

    def setUp(self):
        # Each test gets a fresh client so session cookies cannot leak between tests.
        self.client = self.app.test_client()
        with self.connection.cursor() as cursor:
            cursor.execute(
                """
                TRUNCATE TABLE
                    public.project_status_history,
                    public.project_activities,
                    public.project_waiting_context,
                    public.projects
                RESTART IDENTITY CASCADE;
                INSERT INTO public.projects (id, status, closed_at)
                VALUES ('project-1', 'ongoing', NULL);
                """
            )

    def _login(self, role="admin"):
        with self.client.session_transaction() as session:
            session["username"] = "workflow-tester"
            session["role"] = role

    def _quick_update(self, status="no_update", **extra):
        payload = {"status": status, **extra}
        return self.client.post(
            "/api/presourcing/projects/project-1/quick-update",
            json=payload,
        )

    def test_migration_creates_tables_and_active_context_unique_index(self):
        with self.connection.cursor() as cursor:
            cursor.execute(
                """
                SELECT table_name
                FROM information_schema.tables
                WHERE table_schema='public'
                  AND table_name IN (
                    'project_status_history',
                    'project_activities',
                    'project_waiting_context'
                  )
                ORDER BY table_name
                """
            )
            tables = [row[0] for row in cursor.fetchall()]
            cursor.execute(
                """
                SELECT indexname
                FROM pg_indexes
                WHERE schemaname='public'
                  AND indexname='uq_project_waiting_context_active'
                """
            )
            active_index = cursor.fetchone()

        self.assertEqual(
            tables,
            ["project_activities", "project_status_history", "project_waiting_context"],
        )
        self.assertIsNotNone(active_index)

        with self.connection.cursor() as cursor:
            cursor.execute(
                """
                SELECT
                    has_table_privilege('presourcing_master', 'public.project_status_history', 'SELECT'),
                    has_table_privilege('presourcing_master', 'public.project_status_history', 'INSERT'),
                    has_table_privilege('presourcing_master', 'public.project_status_history', 'UPDATE'),
                    has_table_privilege('presourcing_master', 'public.project_status_history', 'DELETE'),
                    has_table_privilege('presourcing_master', 'public.project_activities', 'SELECT'),
                    has_table_privilege('presourcing_master', 'public.project_activities', 'INSERT'),
                    has_table_privilege('presourcing_master', 'public.project_activities', 'UPDATE'),
                    has_table_privilege('presourcing_master', 'public.project_activities', 'DELETE'),
                    has_table_privilege('presourcing_master', 'public.project_waiting_context', 'SELECT'),
                    has_table_privilege('presourcing_master', 'public.project_waiting_context', 'INSERT'),
                    has_table_privilege('presourcing_master', 'public.project_waiting_context', 'UPDATE'),
                    has_table_privilege('presourcing_master', 'public.project_waiting_context', 'DELETE'),
                    has_sequence_privilege(
                        'presourcing_master',
                        pg_get_serial_sequence('public.project_status_history', 'id'),
                        'USAGE'
                    ),
                    has_sequence_privilege(
                        'presourcing_master',
                        pg_get_serial_sequence('public.project_activities', 'id'),
                        'USAGE'
                    ),
                    has_sequence_privilege(
                        'presourcing_master',
                        pg_get_serial_sequence('public.project_waiting_context', 'id'),
                        'USAGE'
                    )
                """
            )
            privileges = cursor.fetchone()
        self.assertEqual(
            privileges,
            (
                True, True, False, False,  # history: read/append only
                True, True, False, False,  # activities: read/append only
                True, True, True, False,   # waiting context: read/insert/update, no delete
                True, True, True,          # all backing identity sequences: USAGE
            ),
        )

    def test_quick_update_creates_no_update_context_and_history(self):
        self._login()
        response = self._quick_update(
            waiting_stage="after_rfi",
            waiting_for="customer",
            note="Menunggu klarifikasi customer.",
        )

        self.assertEqual(response.status_code, 200)
        with self.connection.cursor(cursor_factory=RealDictCursor) as cursor:
            cursor.execute("SELECT status, closed_at FROM public.projects WHERE id='project-1'")
            project = cursor.fetchone()
            cursor.execute(
                "SELECT waiting_stage, waiting_for, waiting_since, ended_at FROM public.project_waiting_context WHERE project_id='project-1'"
            )
            waiting = cursor.fetchone()
            cursor.execute(
                "SELECT previous_status, new_status FROM public.project_status_history WHERE project_id='project-1'"
            )
            history = cursor.fetchall()
            cursor.execute(
                "SELECT activity_type FROM public.project_activities WHERE project_id='project-1'"
            )
            activities = cursor.fetchall()

        self.assertEqual(project["status"], "no_update")
        self.assertIsNone(project["closed_at"])
        self.assertEqual(waiting["waiting_stage"], "after_rfi")
        self.assertEqual(waiting["waiting_for"], "customer")
        self.assertIsNotNone(waiting["waiting_since"])
        self.assertIsNone(waiting["ended_at"])
        self.assertEqual(len(history), 1)
        self.assertEqual(history[0]["previous_status"], "ongoing")
        self.assertEqual(history[0]["new_status"], "no_update")
        self.assertEqual([item["activity_type"] for item in activities], ["quick_update"])

    def test_follow_up_updates_dates_without_changing_no_update_status(self):
        self._login()
        self._quick_update(
            waiting_stage="before_rfi",
            waiting_for="sales",
        )
        response = self.client.post(
            "/api/presourcing/projects/project-1/follow-ups",
            json={
                "note": "Sales sudah dihubungi melalui email.",
                "next_follow_up_at": "2026-12-05",
            },
        )

        self.assertEqual(response.status_code, 200)
        with self.connection.cursor(cursor_factory=RealDictCursor) as cursor:
            cursor.execute("SELECT status FROM public.projects WHERE id='project-1'")
            project = cursor.fetchone()
            cursor.execute(
                "SELECT last_follow_up_at, next_follow_up_at FROM public.project_waiting_context WHERE project_id='project-1'"
            )
            waiting = cursor.fetchone()
            cursor.execute(
                "SELECT activity_type FROM public.project_activities WHERE project_id='project-1' ORDER BY id"
            )
            activities = cursor.fetchall()

        self.assertEqual(project["status"], "no_update")
        self.assertIsNotNone(waiting["last_follow_up_at"])
        self.assertEqual(waiting["next_follow_up_at"].isoformat(), "2026-12-05")
        self.assertEqual(
            [item["activity_type"] for item in activities],
            ["quick_update", "follow_up"],
        )

    def test_response_received_reopens_project_and_retains_waiting_history(self):
        self._login()
        self._quick_update(
            waiting_stage="non_rfi_other",
            waiting_for="other",
            waiting_for_other="Legal review",
        )
        self.client.post(
            "/api/presourcing/projects/project-1/follow-ups",
            json={"note": "Follow-up pertama.", "next_follow_up_at": "2026-12-05"},
        )

        response = self.client.post(
            "/api/presourcing/projects/project-1/response-received",
            json={"note": "Customer sudah mengirim klarifikasi."},
        )

        self.assertEqual(response.status_code, 200)
        with self.connection.cursor(cursor_factory=RealDictCursor) as cursor:
            cursor.execute("SELECT status, closed_at FROM public.projects WHERE id='project-1'")
            project = cursor.fetchone()
            cursor.execute(
                "SELECT ended_at, resolution_status FROM public.project_waiting_context WHERE project_id='project-1'"
            )
            waiting = cursor.fetchone()
            cursor.execute(
                "SELECT new_status FROM public.project_status_history WHERE project_id='project-1' ORDER BY id"
            )
            history = cursor.fetchall()

        self.assertEqual(project["status"], "ongoing")
        self.assertIsNone(project["closed_at"])
        self.assertIsNotNone(waiting["ended_at"])
        self.assertEqual(waiting["resolution_status"], "ongoing")
        self.assertEqual([item["new_status"] for item in history], ["no_update", "ongoing"])

    def test_win_sets_closed_date(self):
        self._login()
        response = self._quick_update(status="win", note="PO sudah diterima.")
        self.assertEqual(response.status_code, 200)

        with self.connection.cursor(cursor_factory=RealDictCursor) as cursor:
            cursor.execute("SELECT status, closed_at FROM public.projects WHERE id='project-1'")
            project = cursor.fetchone()

        self.assertEqual(project["status"], "win")
        self.assertRegex(project["closed_at"], r"^\d{4}-\d{2}-\d{2}$")

    def test_invalid_no_update_is_rejected_without_partial_write(self):
        self._login()
        response = self._quick_update(status="no_update")
        self.assertEqual(response.status_code, 400)

        with self.connection.cursor() as cursor:
            cursor.execute("SELECT status FROM public.projects WHERE id='project-1'")
            status = cursor.fetchone()[0]
            cursor.execute("SELECT COUNT(*) FROM public.project_activities")
            activity_count = cursor.fetchone()[0]

        self.assertEqual(status, "ongoing")
        self.assertEqual(activity_count, 0)

    def test_non_admin_and_anonymous_users_are_denied(self):
        anonymous_response = self.client.get(
            "/api/presourcing/projects/project-1/workflow"
        )
        self.assertEqual(anonymous_response.status_code, 401)

        anonymous_queue_response = self.client.get("/api/presourcing/workflow-queue")
        self.assertEqual(anonymous_queue_response.status_code, 401)

        self._login(role="buyer")
        denied_response = self.client.get(
            "/api/presourcing/projects/project-1/workflow"
        )
        self.assertEqual(denied_response.status_code, 403)

        denied_queue_response = self.client.get("/api/presourcing/workflow-queue")
        self.assertEqual(denied_queue_response.status_code, 403)

    def test_workflow_queue_returns_due_and_stagnation_metadata_only_for_active_waiting(self):
        self._login()
        self._quick_update(
            waiting_stage="after_rfi",
            waiting_for="customer",
            note="Waiting context must not expose activity content in queue.",
        )
        with self.connection.cursor() as cursor:
            cursor.execute(
                """
                UPDATE public.project_waiting_context
                SET waiting_since = NOW() - INTERVAL '15 days',
                    last_follow_up_at = NOW() - INTERVAL '2 days',
                    next_follow_up_at = (NOW() AT TIME ZONE 'Asia/Jakarta')::date - 1
                WHERE project_id = 'project-1' AND ended_at IS NULL
                """
            )

        response = self.client.get("/api/presourcing/workflow-queue")
        self.assertEqual(response.status_code, 200)
        body = response.get_json()
        self.assertTrue(body["success"])
        self.assertEqual(body["summary"]["action_required_count"], 1)
        self.assertEqual(body["summary"]["follow_up_due_count"], 1)
        self.assertEqual(body["summary"]["critical_count"], 1)
        self.assertFalse(body["has_more"])
        self.assertEqual(len(body["items"]), 1)
        item = body["items"][0]
        self.assertEqual(item["project_id"], "project-1")
        self.assertTrue(item["follow_up_due"])
        self.assertGreaterEqual(item["waiting_elapsed_days"], 15)
        self.assertLess(item["follow_up_days_delta"], 0)
        self.assertEqual(item["stagnation_level"], "critical")
        self.assertNotIn("note", item)
        self.assertNotIn("actor_username", item)

        resolved = self.client.post(
            "/api/presourcing/projects/project-1/response-received",
            json={"note": "Response sudah diterima."},
        )
        self.assertEqual(resolved.status_code, 200)
        empty_response = self.client.get("/api/presourcing/workflow-queue")
        self.assertEqual(empty_response.status_code, 200)
        self.assertEqual(empty_response.get_json()["summary"]["action_required_count"], 0)
        self.assertEqual(empty_response.get_json()["items"], [])

    def test_workflow_queue_returns_server_authoritative_age_and_due_day(self):
        self._login()
        self._quick_update(
            waiting_stage="before_rfi",
            waiting_for="sales",
        )
        with self.connection.cursor() as cursor:
            cursor.execute(
                """
                UPDATE public.project_waiting_context
                SET waiting_since = NOW() - INTERVAL '10 days 5 hours',
                    next_follow_up_at = (NOW() AT TIME ZONE 'Asia/Jakarta')::date
                WHERE project_id = 'project-1' AND ended_at IS NULL
                """
            )

        response = self.client.get("/api/presourcing/workflow-queue")
        self.assertEqual(response.status_code, 200)
        body = response.get_json()
        item = body["items"][0]
        self.assertGreaterEqual(item["waiting_elapsed_days"], 10)
        self.assertLess(item["waiting_elapsed_days"], 14)
        self.assertEqual(item["follow_up_days_delta"], 0)
        self.assertTrue(item["follow_up_due"])
        self.assertEqual(item["stagnation_level"], "warning")
        self.assertEqual(body["summary"]["warning_count"], 1)
        self.assertEqual(body["summary"]["critical_count"], 0)

    def test_workflow_get_returns_activity_and_active_waiting_context(self):
        self._login()
        self._quick_update(
            waiting_stage="after_rfi",
            waiting_for="presales",
            note="Menunggu dokumen presales.",
        )
        response = self.client.get(
            "/api/presourcing/projects/project-1/workflow"
        )

        self.assertEqual(response.status_code, 200)
        body = response.get_json()
        self.assertEqual(body["current_status"], "no_update")
        self.assertEqual(body["waiting_context"]["waiting_for"], "presales")
        self.assertEqual(len(body["activities"]), 1)
        self.assertEqual(body["activities"][0]["activity_type"], "quick_update")


if __name__ == "__main__":
    unittest.main()
