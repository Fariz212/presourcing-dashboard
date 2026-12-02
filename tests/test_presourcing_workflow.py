import unittest

from presourcing_workflow import (
    validate_follow_up_payload,
    validate_quick_update_payload,
    sync_project_status_changes,
)


class QuickUpdateValidationTests(unittest.TestCase):
    def test_no_update_requires_waiting_context(self):
        with self.assertRaises(ValueError):
            validate_quick_update_payload({"status": "no_update"})

    def test_no_update_accepts_known_waiting_values(self):
        result = validate_quick_update_payload({
            "status": "no_update",
            "waiting_stage": "after_rfi",
            "waiting_for": "customer",
            "note": "Menunggu klarifikasi teknis.",
        })
        self.assertEqual(result["status"], "no_update")
        self.assertEqual(result["waiting_stage"], "after_rfi")
        self.assertEqual(result["waiting_for"], "customer")

    def test_other_waiting_party_requires_description(self):
        with self.assertRaises(ValueError):
            validate_quick_update_payload({
                "status": "no_update",
                "waiting_stage": "before_rfi",
                "waiting_for": "other",
            })

    def test_only_four_project_statuses_are_allowed(self):
        with self.assertRaises(ValueError):
            validate_quick_update_payload({"status": "in_progress"})

    def test_standard_status_does_not_require_waiting_context(self):
        result = validate_quick_update_payload({"status": "ongoing"})
        self.assertEqual(result["status"], "ongoing")


class FollowUpValidationTests(unittest.TestCase):
    def test_follow_up_requires_summary_and_date(self):
        with self.assertRaises(ValueError):
            validate_follow_up_payload({"note": "Sudah dihubungi."})

    def test_follow_up_accepts_iso_date(self):
        result = validate_follow_up_payload({
            "note": "Customer meminta revisi quotation.",
            "next_follow_up_at": "2026-12-04",
        })
        self.assertEqual(result["next_follow_up_at"], "2026-12-04")

    def test_follow_up_rejects_invalid_date(self):
        with self.assertRaises(ValueError):
            validate_follow_up_payload({
                "note": "Update.",
                "next_follow_up_at": "04/12/2026",
            })


class _CursorStub:
    def __init__(self, waiting_context=None):
        self.waiting_context = waiting_context
        self.statements = []

    def execute(self, statement, params=None):
        self.statements.append((statement, params))

    def fetchone(self):
        return self.waiting_context


class StatusSyncTests(unittest.TestCase):
    def test_direct_no_update_without_waiting_context_is_rejected(self):
        cursor = _CursorStub()
        incoming = [{"id": "p-1", "status": "no_update"}]
        current = [{"id": "p-1", "status": "ongoing"}]

        result = sync_project_status_changes(cursor, current, incoming, "tester")

        self.assertEqual(result["code"], "NO_UPDATE_CONTEXT_REQUIRED")
        self.assertEqual(incoming[0]["status"], "no_update")
        self.assertEqual(len(cursor.statements), 1)

    def test_transition_to_win_sets_jakarta_closed_date(self):
        cursor = _CursorStub()
        incoming = [{"id": "p-1", "status": "win", "closedAt": None}]
        current = [{"id": "p-1", "status": "ongoing", "closedAt": None}]

        result = sync_project_status_changes(cursor, current, incoming, "tester")

        self.assertIsNone(result)
        self.assertRegex(incoming[0]["closedAt"], r"^\d{4}-\d{2}-\d{2}$")
        self.assertEqual(len(cursor.statements), 2)

    def test_reopening_closed_project_clears_closed_date(self):
        cursor = _CursorStub()
        incoming = [{"id": "p-1", "status": "ongoing", "closedAt": "2026-11-30"}]
        current = [{"id": "p-1", "status": "win", "closedAt": "2026-11-30"}]

        result = sync_project_status_changes(cursor, current, incoming, "tester")

        self.assertIsNone(result)
        self.assertIsNone(incoming[0]["closedAt"])


if __name__ == "__main__":
    unittest.main()
