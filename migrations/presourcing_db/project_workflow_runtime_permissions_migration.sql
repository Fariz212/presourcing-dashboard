-- Apply this migration to presourcing_db ONLY (never leasing_db).
-- Grant the Presourcing application role only the privileges required by the
-- workflow routes. The app reads history/activity, appends audit records, and
-- maintains the active waiting context; it does not edit or delete audit rows.

BEGIN;

-- Reconcile any earlier direct grants to this application role. History and
-- activity are append-only; waiting context may be updated but not deleted.
REVOKE UPDATE, DELETE
    ON TABLE public.project_status_history
    FROM presourcing_master;

REVOKE UPDATE, DELETE
    ON TABLE public.project_activities
    FROM presourcing_master;

REVOKE DELETE
    ON TABLE public.project_waiting_context
    FROM presourcing_master;

GRANT SELECT, INSERT
    ON TABLE public.project_status_history
    TO presourcing_master;

GRANT SELECT, INSERT
    ON TABLE public.project_activities
    TO presourcing_master;

GRANT SELECT, INSERT, UPDATE
    ON TABLE public.project_waiting_context
    TO presourcing_master;

-- Identity columns use backing sequences. Grant only the sequences owned by
-- these three workflow tables instead of granting access to every public sequence.
DO $workflow_permissions$
DECLARE
    sequence_name TEXT;
BEGIN
    FOREACH sequence_name IN ARRAY ARRAY[
        pg_get_serial_sequence('public.project_status_history', 'id'),
        pg_get_serial_sequence('public.project_activities', 'id'),
        pg_get_serial_sequence('public.project_waiting_context', 'id')
    ]
    LOOP
        IF sequence_name IS NOT NULL THEN
            EXECUTE format(
                'GRANT USAGE, SELECT ON SEQUENCE %s TO presourcing_master',
                sequence_name
            );
        END IF;
    END LOOP;
END
$workflow_permissions$;

COMMIT;
