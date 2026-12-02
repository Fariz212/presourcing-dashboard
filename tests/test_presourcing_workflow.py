import unittest

from presourcing_workflow import (
    validate_follow_up_payload,
    validate_quick_update_payload,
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


if __name__ == "__main__":
    unittest.main()
