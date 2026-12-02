"""PostgreSQL-backed workflow history for Presourcing Material & Services projects."""

import json
from datetime import date, datetime
from zoneinfo import ZoneInfo

from flask import jsonify, request, session
from psycopg2.extras import RealDictCursor


VALID_STATUSES = frozenset({"ongoing", "no_update", "win", "lose"})
WAITING_STAGES = frozenset({"before_rfi", "after_rfi", "non_rfi_other"})
WAITING_FOR = frozenset({"presales", "sales", "customer", "internal_presourcing", "other"})


def _clean_text(value, field_name, max_length=5000, required=False):
    value = str(value or "").strip()
    if required and not value:
        raise ValueError(f"{field_name} wajib diisi.")
    if len(value) > max_length:
        raise ValueError(f"{field_name} maksimal {max_length} karakter.")
    return value


def validate_quick_update_payload(payload):
    if not isinstance(payload, dict):
        raise ValueError("Payload Quick Update tidak valid.")

    status = _clean_text(payload.get("status"), "Status", 30, required=True).lower()
    if status not in VALID_STATUSES:
        raise ValueError("Status harus Ongoing, No Update, Win, atau Lose.")

    note = _clean_text(payload.get("note"), "Catatan")
    result = {"status": status, "note": note}

    if status == "no_update":
        stage = _clean_text(payload.get("waiting_stage"), "Waiting Stage", 40, required=True)
        waiting_for = _clean_text(payload.get("waiting_for"), "Waiting For", 40, required=True)
        waiting_for_other = _clean_text(payload.get("waiting_for_other"), "Keterangan Other", 300)
        if stage not in WAITING_STAGES:
            raise ValueError("Waiting Stage tidak valid.")
        if waiting_for not in WAITING_FOR:
            raise ValueError("Waiting For tidak valid.")
        if waiting_for == "other" and not waiting_for_other:
            raise ValueError("Jelaskan pihak pada pilihan Waiting For: Other.")
        result.update({
            "waiting_stage": stage,
            "waiting_for": waiting_for,
            "waiting_for_other": waiting_for_other or None,
        })

    return result


def validate_follow_up_payload(payload):
    if not isinstance(payload, dict):
        raise ValueError("Payload Follow-up tidak valid.")

    note = _clean_text(payload.get("note"), "Ringkasan follow-up", required=True)
    next_follow_up_at = _clean_text(payload.get("next_follow_up_at"), "Next Follow-up", 10, required=True)
    try:
        parsed = datetime.strptime(next_follow_up_at, "%Y-%m-%d").date()
    except ValueError as exc:
        raise ValueError("Next Follow-up harus berformat YYYY-MM-DD.") from exc
    if parsed.isoformat() != next_follow_up_at:
        raise ValueError("Next Follow-up harus berformat YYYY-MM-DD.")

    return {"note": note, "next_follow_up_at": next_follow_up_at}


def _serialize_row(row):
    if not row:
        return None
    result = dict(row)
    for key, value in result.items():
        if isinstance(value, (datetime, date)):
            result[key] = value.isoformat()
    return result


def _record_activity(cursor, project_id, activity_type, actor, note, metadata=None):
    cursor.execute(
        """
        INSERT INTO public.project_activities
            (project_id, activity_type, actor_username, note, metadata)
        VALUES (%s, %s, %s, %s, %s::jsonb)
        """,
        (project_id, activity_type, actor, note or None, json.dumps(metadata or {}, ensure_ascii=False)),
    )


def _record_status_history(cursor, project_id, previous_status, new_status, actor, note):
    cursor.execute(
        """
        INSERT INTO public.project_status_history
            (project_id, previous_status, new_status, actor_username, note)
        VALUES (%s, %s, %s, %s, %s)
        """,
        (project_id, previous_status, new_status, actor, note or None),
    )


def sync_project_status_changes(cursor, current_projects, incoming_projects, actor):
    """Keep generic Project edits consistent with workflow history and No Update invariants."""
    current_by_id = {str(item.get("id")): item for item in (current_projects or [])}
    actor = str(actor or "unknown")[:150]

    for incoming in incoming_projects or []:
        project_id = str(incoming.get("id") or "").strip()
        current = current_by_id.get(project_id)
        incoming_status = str(incoming.get("status") or (current or {}).get("status") or "ongoing").strip().lower()
        incoming["status"] = incoming_status

        if incoming_status not in VALID_STATUSES:
            if current and incoming_status == str(current.get("status") or "").strip().lower():
                continue
            return {
                "code": "INVALID_PROJECT_STATUS",
                "message": "Status project tidak valid. Gunakan Quick Update untuk mengelola No Update.",
            }

        if not current:
            if incoming_status == "no_update":
                return {
                    "code": "NO_UPDATE_CONTEXT_REQUIRED",
                    "message": "Project baru tidak dapat langsung dibuat sebagai No Update. Simpan project terlebih dahulu, lalu gunakan Quick Update beserta Waiting Stage dan Waiting For.",
                }
            continue

        previous_status = str(current.get("status") or "ongoing").strip().lower()
        if previous_status == incoming_status:
            continue

        if incoming_status == "no_update":
            cursor.execute(
                """
                SELECT id
                FROM public.project_waiting_context
                WHERE project_id = %s AND ended_at IS NULL
                LIMIT 1
                FOR UPDATE
                """,
                (project_id,),
            )
            if not cursor.fetchone():
                return {
                    "code": "NO_UPDATE_CONTEXT_REQUIRED",
                    "message": "Status No Update harus dibuat melalui Quick Update agar Waiting Stage dan Waiting For tercatat.",
                }

        if previous_status == "no_update" and incoming_status != "no_update":
            cursor.execute(
                """
                UPDATE public.project_waiting_context
                SET ended_at = NOW(), resolution_status = %s
                WHERE project_id = %s AND ended_at IS NULL
                """,
                (incoming_status, project_id),
            )

        _record_status_history(
            cursor,
            project_id,
            previous_status,
            incoming_status,
            actor,
            "Status diperbarui melalui form Project.",
        )
        _record_activity(
            cursor,
            project_id,
            "status_change",
            actor,
            f"Status berubah dari {previous_status} menjadi {incoming_status}.",
            {"previous_status": previous_status, "new_status": incoming_status, "source": "project_form"},
        )

        closed_statuses = {"win", "lose"}
        if previous_status in closed_statuses and incoming_status not in closed_statuses:
            incoming["closedAt"] = None
        elif previous_status not in closed_statuses and incoming_status in closed_statuses:
            if not str(incoming.get("closedAt") or "").strip():
                incoming["closedAt"] = datetime.now(ZoneInfo("Asia/Jakarta")).date().isoformat()

    return None


def register_presourcing_workflow_routes(app, get_db_connection, has_ms_access):
    def access_error():
        if not session.get("username"):
            return jsonify({"success": False, "message": "Login diperlukan."}), 401
        if not has_ms_access(session.get("role")):
            return jsonify({"success": False, "message": "Akses hanya untuk tim Material & Services."}), 403
        return None

    def lock_project(cursor, project_id):
        project_id = str(project_id or "").strip()
        if not project_id or len(project_id) > 200:
            return None
        cursor.execute(
            "SELECT id, status, closed_at FROM public.projects WHERE id = %s FOR UPDATE",
            (project_id,),
        )
        return cursor.fetchone()

    def active_waiting_context(cursor, project_id):
        cursor.execute(
            """
            SELECT *
            FROM public.project_waiting_context
            WHERE project_id = %s AND ended_at IS NULL
            ORDER BY id DESC
            LIMIT 1
            FOR UPDATE
            """,
            (project_id,),
        )
        return cursor.fetchone()

    def update_project_status(cursor, project_id, previous_status, new_status, actor, note, activity_type, metadata=None):
        if previous_status != new_status:
            _record_status_history(cursor, project_id, previous_status, new_status, actor, note)
        cursor.execute(
            """
            UPDATE public.projects
            SET status = %s,
                closed_at = CASE
                    WHEN %s IN ('win', 'lose') THEN COALESCE(NULLIF(closed_at, ''), (NOW() AT TIME ZONE 'Asia/Jakarta')::date::text)
                    ELSE NULL
                END
            WHERE id = %s
            """,
            (new_status, new_status, project_id),
        )
        _record_activity(cursor, project_id, activity_type, actor, note, metadata)

    @app.route("/api/presourcing/workflow-queue", methods=["GET"])
    def presourcing_workflow_queue():
        """Return bounded, read-only metadata for active No Update work items."""
        denied = access_error()
        if denied:
            return denied

        try:
            with get_db_connection() as conn:
                with conn.cursor(cursor_factory=RealDictCursor) as cursor:
                    cursor.execute(
                        """
                        SELECT
                            w.project_id,
                            w.waiting_stage,
                            w.waiting_for,
                            w.waiting_for_other,
                            w.waiting_since,
                            GREATEST(
                                0,
                                FLOOR(EXTRACT(EPOCH FROM (NOW() - w.waiting_since)) / 86400)
                            )::INTEGER AS waiting_elapsed_days,
                            w.last_follow_up_at,
                            w.next_follow_up_at,
                            CASE
                                WHEN w.next_follow_up_at IS NOT NULL
                                THEN w.next_follow_up_at - (NOW() AT TIME ZONE 'Asia/Jakarta')::date
                                ELSE NULL
                            END AS follow_up_days_delta,
                            (
                                w.next_follow_up_at IS NOT NULL
                                AND w.next_follow_up_at <= (NOW() AT TIME ZONE 'Asia/Jakarta')::date
                            ) AS follow_up_due,
                            CASE
                                WHEN w.waiting_since <= NOW() - INTERVAL '14 days' THEN 'critical'
                                WHEN w.waiting_since <= NOW() - INTERVAL '8 days' THEN 'warning'
                                ELSE 'normal'
                            END AS stagnation_level,
                            COUNT(*) OVER () AS total_count,
                            COUNT(*) FILTER (WHERE
                                w.next_follow_up_at IS NOT NULL
                                AND w.next_follow_up_at <= (NOW() AT TIME ZONE 'Asia/Jakarta')::date
                            ) OVER () AS follow_up_due_count,
                            COUNT(*) FILTER (WHERE
                                w.waiting_since <= NOW() - INTERVAL '14 days'
                            ) OVER () AS critical_count,
                            COUNT(*) FILTER (WHERE
                                w.waiting_since <= NOW() - INTERVAL '8 days'
                            ) OVER () AS warning_count
                        FROM public.project_waiting_context AS w
                        INNER JOIN public.projects AS p ON p.id = w.project_id
                        WHERE w.ended_at IS NULL
                          AND p.status = 'no_update'
                        ORDER BY
                            (w.next_follow_up_at IS NOT NULL AND
                             w.next_follow_up_at <= (NOW() AT TIME ZONE 'Asia/Jakarta')::date) DESC,
                            w.next_follow_up_at ASC NULLS LAST,
                            w.waiting_since ASC,
                            w.id ASC
                        LIMIT 2001
                        """
                    )
                    rows = cursor.fetchall()

            total_count = int(rows[0]["total_count"]) if rows else 0
            due_count = int(rows[0]["follow_up_due_count"]) if rows else 0
            critical_count = int(rows[0]["critical_count"]) if rows else 0
            warning_count = int(rows[0]["warning_count"]) if rows else 0
            contexts = [_serialize_row(row) for row in rows[:2000]]
            return jsonify({
                "success": True,
                "items": contexts,
                "summary": {
                    "action_required_count": total_count,
                    "follow_up_due_count": due_count,
                    "critical_count": critical_count,
                    "warning_count": warning_count,
                },
                "has_more": total_count > 2000,
                "limit": 2000,
            }), 200
        except Exception:
            app.logger.exception("Failed to load Presourcing workflow queue")
            return jsonify({"success": False, "message": "Ringkasan follow-up belum tersedia."}), 503

    @app.route("/api/presourcing/projects/<project_id>/workflow", methods=["GET"])
    def presourcing_project_workflow(project_id):
        denied = access_error()
        if denied:
            return denied

        try:
            with get_db_connection() as conn:
                with conn.cursor(cursor_factory=RealDictCursor) as cursor:
                    cursor.execute("SELECT id, status FROM public.projects WHERE id = %s", (project_id,))
                    project = cursor.fetchone()
                    if not project:
                        return jsonify({"success": False, "message": "Project tidak ditemukan."}), 404

                    cursor.execute(
                        """
                        SELECT *
                        FROM public.project_waiting_context
                        WHERE project_id = %s AND ended_at IS NULL
                        ORDER BY id DESC
                        LIMIT 1
                        """,
                        (project_id,),
                    )
                    waiting = _serialize_row(cursor.fetchone())

                    cursor.execute(
                        """
                        SELECT id, activity_type, actor_username, note, metadata, created_at
                        FROM public.project_activities
                        WHERE project_id = %s
                        ORDER BY created_at DESC, id DESC
                        LIMIT 50
                        """,
                        (project_id,),
                    )
                    activities = [_serialize_row(row) for row in cursor.fetchall()]
                    activities.reverse()

                    cursor.execute(
                        """
                        SELECT id, previous_status, new_status, actor_username, note, changed_at
                        FROM public.project_status_history
                        WHERE project_id = %s
                        ORDER BY changed_at DESC, id DESC
                        LIMIT 50
                        """,
                        (project_id,),
                    )
                    status_history = [_serialize_row(row) for row in cursor.fetchall()]
                    status_history.reverse()

            return jsonify({
                "success": True,
                "current_status": project["status"],
                "waiting_context": waiting,
                "activities": activities,
                "status_history": status_history,
            }), 200
        except Exception:
            app.logger.exception("Failed to load Presourcing project workflow")
            return jsonify({"success": False, "message": "Riwayat aktivitas belum tersedia. Pastikan migrasi workflow Presourcing sudah diterapkan."}), 503

    @app.route("/api/presourcing/projects/<project_id>/quick-update", methods=["POST"])
    def presourcing_project_quick_update(project_id):
        denied = access_error()
        if denied:
            return denied

        try:
            payload = validate_quick_update_payload(request.get_json(silent=True))
        except ValueError as exc:
            return jsonify({"success": False, "message": str(exc)}), 400

        actor = str(session.get("username") or "unknown")[:150]
        try:
            with get_db_connection() as conn:
                with conn.cursor(cursor_factory=RealDictCursor) as cursor:
                    project = lock_project(cursor, project_id)
                    if not project:
                        return jsonify({"success": False, "message": "Project tidak ditemukan."}), 404

                    project_id = str(project["id"])
                    previous_status = str(project.get("status") or "ongoing").strip().lower()
                    new_status = payload["status"]
                    waiting = active_waiting_context(cursor, project_id)

                    if new_status == "no_update":
                        if waiting:
                            cursor.execute(
                                """
                                UPDATE public.project_waiting_context
                                SET waiting_stage = %s, waiting_for = %s, waiting_for_other = %s
                                WHERE id = %s
                                """,
                                (payload["waiting_stage"], payload["waiting_for"], payload.get("waiting_for_other"), waiting["id"]),
                            )
                        else:
                            cursor.execute(
                                """
                                INSERT INTO public.project_waiting_context
                                    (project_id, waiting_stage, waiting_for, waiting_for_other, created_by)
                                VALUES (%s, %s, %s, %s, %s)
                                """,
                                (project_id, payload["waiting_stage"], payload["waiting_for"], payload.get("waiting_for_other"), actor),
                            )
                    elif waiting:
                        cursor.execute(
                            """
                            UPDATE public.project_waiting_context
                            SET ended_at = NOW(), resolution_status = %s
                            WHERE id = %s
                            """,
                            (new_status, waiting["id"]),
                        )

                    metadata = {"previous_status": previous_status, "new_status": new_status}
                    if new_status == "no_update":
                        metadata.update({
                            "waiting_stage": payload["waiting_stage"],
                            "waiting_for": payload["waiting_for"],
                            "waiting_for_other": payload.get("waiting_for_other"),
                        })

                    update_project_status(
                        cursor,
                        project_id,
                        previous_status,
                        new_status,
                        actor,
                        payload.get("note") or "Quick Update.",
                        "quick_update",
                        metadata,
                    )
                    conn.commit()

            return jsonify({"success": True, "message": "Quick Update berhasil disimpan."}), 200
        except Exception:
            app.logger.exception("Failed to save Presourcing project Quick Update")
            return jsonify({"success": False, "message": "Quick Update gagal disimpan. Tidak ada perubahan parsial yang disimpan."}), 503

    @app.route("/api/presourcing/projects/<project_id>/follow-ups", methods=["POST"])
    def presourcing_project_follow_up(project_id):
        denied = access_error()
        if denied:
            return denied

        try:
            payload = validate_follow_up_payload(request.get_json(silent=True))
        except ValueError as exc:
            return jsonify({"success": False, "message": str(exc)}), 400

        actor = str(session.get("username") or "unknown")[:150]
        try:
            with get_db_connection() as conn:
                with conn.cursor(cursor_factory=RealDictCursor) as cursor:
                    project = lock_project(cursor, project_id)
                    if not project:
                        return jsonify({"success": False, "message": "Project tidak ditemukan."}), 404
                    if str(project.get("status") or "").strip().lower() != "no_update":
                        return jsonify({"success": False, "message": "Follow-up hanya dapat dicatat saat project berstatus No Update."}), 409

                    waiting = active_waiting_context(cursor, str(project["id"]))
                    if not waiting:
                        return jsonify({"success": False, "message": "Konteks No Update aktif tidak ditemukan. Perbarui status melalui Quick Update."}), 409

                    cursor.execute(
                        """
                        UPDATE public.project_waiting_context
                        SET last_follow_up_at = NOW(), next_follow_up_at = %s
                        WHERE id = %s
                        """,
                        (payload["next_follow_up_at"], waiting["id"]),
                    )
                    _record_activity(
                        cursor,
                        str(project["id"]),
                        "follow_up",
                        actor,
                        payload["note"],
                        {"next_follow_up_at": payload["next_follow_up_at"]},
                    )
                    conn.commit()

            return jsonify({"success": True, "message": "Follow-up berhasil dicatat."}), 200
        except Exception:
            app.logger.exception("Failed to save Presourcing project follow-up")
            return jsonify({"success": False, "message": "Follow-up gagal dicatat. Tidak ada perubahan parsial yang disimpan."}), 503

    @app.route("/api/presourcing/projects/<project_id>/response-received", methods=["POST"])
    def presourcing_project_response_received(project_id):
        denied = access_error()
        if denied:
            return denied

        payload = request.get_json(silent=True)
        if payload is None:
            payload = {}
        if not isinstance(payload, dict):
            return jsonify({"success": False, "message": "Payload Response Received tidak valid."}), 400
        try:
            note = _clean_text(payload.get("note"), "Catatan")
        except ValueError as exc:
            return jsonify({"success": False, "message": str(exc)}), 400

        actor = str(session.get("username") or "unknown")[:150]
        try:
            with get_db_connection() as conn:
                with conn.cursor(cursor_factory=RealDictCursor) as cursor:
                    project = lock_project(cursor, project_id)
                    if not project:
                        return jsonify({"success": False, "message": "Project tidak ditemukan."}), 404
                    previous_status = str(project.get("status") or "").strip().lower()
                    if previous_status != "no_update":
                        return jsonify({"success": False, "message": "Response Received hanya berlaku untuk project berstatus No Update."}), 409

                    waiting = active_waiting_context(cursor, str(project["id"]))
                    if not waiting:
                        return jsonify({"success": False, "message": "Konteks No Update aktif tidak ditemukan."}), 409

                    cursor.execute(
                        """
                        UPDATE public.project_waiting_context
                        SET ended_at = NOW(), resolution_status = 'ongoing'
                        WHERE id = %s
                        """,
                        (waiting["id"],),
                    )
                    update_project_status(
                        cursor,
                        str(project["id"]),
                        previous_status,
                        "ongoing",
                        actor,
                        note or "Response diterima; status kembali menjadi Ongoing.",
                        "response_received",
                        {"previous_status": previous_status, "new_status": "ongoing"},
                    )
                    conn.commit()

            return jsonify({"success": True, "message": "Response Received dicatat. Status kembali menjadi Ongoing."}), 200
        except Exception:
            app.logger.exception("Failed to record Presourcing project response")
            return jsonify({"success": False, "message": "Response Received gagal dicatat. Tidak ada perubahan parsial yang disimpan."}), 503
