# PR #28 — Workflow Runtime Permission Migration Runbook

**Target database:** `presourcing_db`  
**Application role:** `presourcing_master`  
**Migration:** `migrations/presourcing_db/project_workflow_runtime_permissions_migration.sql`  
**PR branch:** `fix/project-create-modal-and-overview-no-update-20261203`

## Scope and safety

This is a permission-only migration. It reconciles the application role's direct table privileges: it revokes excess UPDATE/DELETE access from append-only history/activity tables and DELETE access from waiting context, then grants the required table and identity-sequence privileges. It does not create, alter, truncate, or delete tables or business records.

**Never execute this migration against `leasing_db`.** PostgreSQL grants are database-local. The application currently uses the same configured database role for both connection pools, but this migration must be executed only while connected to `presourcing_db`.

This runbook does not require a checkout, pull, application restart, merge, or deployment. Fetch only the migration file from the PR branch. Do not change the active deployment branch.

## 1. Confirm the current server checkout

Run on the VPS:

```bash
cd "$HOME/presourcing-dev"
git status --short
git branch --show-current
```

Review the output. Do not stash, reset, clean, checkout, or pull as part of this procedure. Preserve any local modifications.

## 2. Fetch only the migration file

```bash
PR_BRANCH="fix/project-create-modal-and-overview-no-update-20261203"
MIGRATION_PATH="migrations/presourcing_db/project_workflow_runtime_permissions_migration.sql"
MIGRATION_FILE="/tmp/project_workflow_runtime_permissions_migration.sql"

# Stop this block immediately if any command fails; do not reuse an older FETCH_HEAD.
set -e
git fetch --no-tags origin "$PR_BRANCH"
git show "FETCH_HEAD:$MIGRATION_PATH" > "$MIGRATION_FILE"
chmod 600 "$MIGRATION_FILE"
test -s "$MIGRATION_FILE"
sed -n '1,200p' "$MIGRATION_FILE"
```

Inspect the SQL. It should contain only the intended `REVOKE` and `GRANT` statements and identity-sequence grant block. The REVOKE statements must be limited to the three named workflow tables and `presourcing_master`. Stop if the file is missing or differs from the reviewed migration in PR #28.

This fetch updates Git's fetched-object metadata only; it does not switch the deployment branch or modify the working tree.

## 3. Check backup destination and create a database backup

Use the approved PostgreSQL administrator connection method. For a host-local PostgreSQL installation using peer authentication:

```bash
# Stop immediately if the dump, archive check, or any validation command fails.
set -e
df -h "$HOME"
umask 077
BACKUP_FILE="$HOME/presourcing_db_before_pr28_workflow_permissions_$(date +%Y%m%d_%H%M%S).dump"

sudo -u postgres pg_dump -Fc -d presourcing_db > "$BACKUP_FILE"
chmod 600 "$BACKUP_FILE"
test -s "$BACKUP_FILE"
pg_restore --list "$BACKUP_FILE" > "$BACKUP_FILE.list"
test -s "$BACKUP_FILE.list"
head -20 "$BACKUP_FILE.list"
```

Do not continue unless the dump exists, is non-empty, and `pg_restore --list` can read it. If PostgreSQL is containerized or remotely hosted, use the established administrator connection path for both backup and SQL commands; do not guess a container name or put a database password directly in a command.

## 4. Preflight the exact target

Connect as a PostgreSQL administrator to the explicitly named database:

```bash
sudo -u postgres psql -X -v ON_ERROR_STOP=1 -d presourcing_db
```

Run:

```sql
SELECT current_database() AS target_database,
       current_user AS connected_role,
       session_user AS session_role;

DO $preflight$
BEGIN
    IF current_database() <> 'presourcing_db' THEN
        RAISE EXCEPTION 'Wrong database. Expected presourcing_db; no migration must run here.';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_roles
        WHERE rolname = 'presourcing_master' AND rolcanlogin
    ) THEN
        RAISE EXCEPTION 'Required login role presourcing_master does not exist or cannot log in.';
    END IF;

    IF to_regclass('public.project_status_history') IS NULL
       OR to_regclass('public.project_activities') IS NULL
       OR to_regclass('public.project_waiting_context') IS NULL THEN
        RAISE EXCEPTION 'One or more workflow tables are missing. Apply/reconcile the base workflow migration first; stop here.';
    END IF;
END
$preflight$;

SELECT rolname, rolcanlogin
FROM pg_roles
WHERE rolname = 'presourcing_master';

SELECT
    has_database_privilege('presourcing_master', 'presourcing_db', 'CONNECT') AS database_connect,
    has_schema_privilege('presourcing_master', 'public', 'USAGE') AS public_schema_usage,
    has_table_privilege('presourcing_master', 'public.project_status_history', 'SELECT') AS history_select,
    has_table_privilege('presourcing_master', 'public.project_status_history', 'INSERT') AS history_insert,
    has_table_privilege('presourcing_master', 'public.project_activities', 'SELECT') AS activities_select,
    has_table_privilege('presourcing_master', 'public.project_activities', 'INSERT') AS activities_insert,
    has_table_privilege('presourcing_master', 'public.project_waiting_context', 'SELECT') AS waiting_select,
    has_table_privilege('presourcing_master', 'public.project_waiting_context', 'INSERT') AS waiting_insert,
    has_table_privilege('presourcing_master', 'public.project_waiting_context', 'UPDATE') AS waiting_update;
```

Exit with `\q`. If the database name, application role, or required table check does not match, stop. Do not try the migration against another database.

## 5. Apply the permission migration

Only after the backup and preflight checks pass:

```bash
sudo -u postgres psql -X -v ON_ERROR_STOP=1 \
  -d presourcing_db < "$MIGRATION_FILE"
```

Use stdin redirection here rather than `psql -f`: the migration file was created by the VPS login account with mode `600`, so the `postgres` OS account cannot open that file by path. The invoking shell opens it before `sudo` starts `psql`, preserving the restrictive file permissions while the SQL session still runs as the PostgreSQL administrator.

The SQL file wraps the permission reconciliation (REVOKE + GRANT) in a transaction. A SQL error should abort the command; capture the error and stop rather than retrying against a different database.

## 6. Verify table and sequence privileges

```bash
sudo -u postgres psql -X -v ON_ERROR_STOP=1 -d presourcing_db
```

Run:

```sql
SELECT current_database() AS target_database;

SELECT
    has_table_privilege('presourcing_master', 'public.project_status_history', 'SELECT') AS history_select,
    has_table_privilege('presourcing_master', 'public.project_status_history', 'INSERT') AS history_insert,
    has_table_privilege('presourcing_master', 'public.project_activities', 'SELECT') AS activities_select,
    has_table_privilege('presourcing_master', 'public.project_activities', 'INSERT') AS activities_insert,
    has_table_privilege('presourcing_master', 'public.project_waiting_context', 'SELECT') AS waiting_select,
    has_table_privilege('presourcing_master', 'public.project_waiting_context', 'INSERT') AS waiting_insert,
    has_table_privilege('presourcing_master', 'public.project_waiting_context', 'UPDATE') AS waiting_update;

SELECT
    has_table_privilege('presourcing_master', 'public.project_status_history', 'UPDATE') AS history_update,
    has_table_privilege('presourcing_master', 'public.project_status_history', 'DELETE') AS history_delete,
    has_table_privilege('presourcing_master', 'public.project_activities', 'UPDATE') AS activities_update,
    has_table_privilege('presourcing_master', 'public.project_activities', 'DELETE') AS activities_delete,
    has_table_privilege('presourcing_master', 'public.project_waiting_context', 'DELETE') AS waiting_delete;

SELECT
    has_sequence_privilege(
        'presourcing_master',
        pg_get_serial_sequence('public.project_status_history', 'id'),
        'USAGE'
    ) AS history_sequence_usage,
    has_sequence_privilege(
        'presourcing_master',
        pg_get_serial_sequence('public.project_activities', 'id'),
        'USAGE'
    ) AS activities_sequence_usage,
    has_sequence_privilege(
        'presourcing_master',
        pg_get_serial_sequence('public.project_waiting_context', 'id'),
        'USAGE'
    ) AS waiting_sequence_usage;
```

Expected: database is `presourcing_db`; database CONNECT, schema USAGE, required table privileges, and all three sequence USAGE checks are `true`. The excess privileges must be `false`: history UPDATE/DELETE, activities UPDATE/DELETE, and waiting-context DELETE. If a required privilege is false, an excess privilege is true, or a sequence resolves to NULL, stop and report the output. Do not grant broad privileges such as `ALL ON ALL TABLES IN SCHEMA public`.

## 7. Runtime verification

The SQL privilege check is not the same as an application acceptance test.

After the permission checks pass:
- Do not restart Gunicorn solely for these permission changes; PostgreSQL ACL changes take effect for subsequent statements in existing sessions.
- Verify the workflow through the application using a designated test Project or a staging environment.
- Confirm Quick Update to No Update, its Waiting Stage/Waiting For context, Follow-up, Response Received, and status persistence after reload.
- Do not use a live business Project as a disposable test record unless its owner has approved the status/activity changes. Workflow history is intentionally retained.
- Keep PR #28 Draft until runtime acceptance has been recorded.

## Stop conditions

Stop and report the exact error/output if:
- The connected database is not `presourcing_db`.
- The application role or any of the three workflow tables is missing.
- A verified backup cannot be produced.
- Any SQL statement fails.
- Any required post-migration privilege is false, any forbidden privilege remains true, or any required sequence USAGE check is false.

Do not restore the whole database for a failed permission-only migration. Do not run this migration in `leasing_db`, and do not modify or restart the production application as part of the database grant step.
