# Projects Workspace — 7 Wastes Redesign

## Scope contract

This work redesigns the Presourcing **Projects** workspace only.

### Frozen areas — no redesign or calculation changes
- Overview page: preserve its six KPI structure, reports, KPI definitions, calculations, charts, and overall layout. The narrowly approved No Update visibility enhancement may add a count to the existing Total Project card and a compact No Update label in existing status cells only.
- Team & Load page: preserve the UI, workload calculations, filters, and reports. The narrowly approved copy correction may clarify that Active Projects means Ongoing + No Update; no metric or calculation changes.
- Leasing module and its database remain completely untouched.
- Existing Project → SoW → BoQ → Item structure, SPH calculations, PIC/Lead logic, Excel revision workflow, document audit trail, and project records.

### Preserve
- No Update / Ongoing / Win / Lose workflow.
- Waiting Stage and Waiting For context.
- Follow-up history and next follow-up date.
- Response Received transition and append-only activity history.
- Existing authorization and Material & Services scope rules.

## UX outcomes mapped to 7 Wastes

| Waste | Intended UX outcome |
|---|---|
| Waiting | Make projects requiring action and follow-up due visible without opening every project. |
| Motion | Put common project actions at the point where the user makes a decision. |
| Transportation | Keep project identity, ownership, workflow state, and next action together. |
| Overprocessing | Reduce repeated navigation and redundant form entry; retain explicit confirmation for destructive actions. |
| Inventory | Let users focus the register by actionable state, owner, and priority rather than scan an undifferentiated long table. |
| Defects | Preserve validation, explicit save feedback, audit history, and safe BoQ revision/deletion confirmation. |
| Overproduction | Show decision-critical information first; reveal commercial and BoQ detail on demand. |

## Target information architecture

### Projects register
1. Search by project name / requestor.
2. Work-queue filters: All Projects, Action Required, Follow-up Due, Active, Closed.
3. Compact project rows with project, requestor, owner, operational status, pipeline, and commercial summary.
4. Contextual quick actions without opening the full detail.
5. Clear empty, loading, and filtered-empty states.

### Project workspace
1. Identity and ownership summary.
2. Next action / waiting context.
3. Quick Update, Record Follow-up, Response Received.
4. Activity timeline.
5. Commercial documents.
6. Scope of Work and BoQ, collapsed or progressively disclosed.
7. Existing Edit, Delete, Excel download, and revision actions retained.

## Implementation sequence

- P1 — Implemented on feature branch: Projects register search, All Projects / Action Required / Follow-up Due / Active / Closed queue filters, status summaries, compact hierarchy, and row-level Quick Update.
- P2 — Implemented on feature branch: project identity and ownership summary, prominent workflow panel, and progressive disclosure for documents and SoW / BoQ; existing Excel, edit, delete, and upload actions retained.
- P3 — Implemented on feature branch: added an authenticated read-only `/api/presourcing/workflow-queue` endpoint. It returns only active No Update waiting metadata, uses Jakarta-local due-date comparison, calculates 8-day / 14-day stagnation flags, and caps the returned detail list at 2,000 while retaining aggregate counts. Projects UI shows Action Required, Follow-up Due, next follow-up, waiting party, and stagnation markers. No status is inferred from stale client cache.
- P4 — Backend and automated validation implemented: CI validates the JavaScript assets and integration coverage exercises the bounded queue endpoint, access control, due-date detection, stagnation levels, and exclusion of resolved contexts. Browser regression remains required before merge or VPS deployment.

## Acceptance gates

- No changes to Overview or Team & Load calculations, chart configuration, reports, or overall layout. Approved exceptions are limited to the existing Overview No Update count/status labels and the Team & Load Active Projects helper-copy correction described above.
- No Leasing files, routes, database, or service changes.
- No schema changes unless separately justified and reviewed.
- Existing projects, SoW, BoQ, Item, SPH, PIC, documents, and workflow history remain intact.
- No destructive Git operations or broad data resets.
- UI changes are limited to the Projects tab and its styles/events.


## P5 — Complete Projects Workspace refinement

This pass consolidates the register, project detail, workflow panel, and Create/Edit form into one operational experience. It supersedes the earlier incremental visual refinements for the next VPS deployment. The earlier PR #23 code is included in this final package; it is not intended to be deployed separately.

### Final information hierarchy

1. **Action signals:** follow-ups due, waiting 8–13 days, and waiting at least 14 days.
2. **Single category layer:** All, Action Required, Follow-up Due, Active, Closed. There is no second workflow-status dropdown.
3. **One criteria row:** search, priority, and explicit sorting.
4. **One seven-column register:** Project/Priority, Lead/Requester, EWS/Workflow/Next Action, Pipeline, SPH/Efficiency, Project Age/Lead Time, Actions.
5. **One explicit detail toggle:** Quick Update and Detail are distinct actions; clicking a row is not an ambiguous hidden interaction.
6. **Expanded workspace:** ownership and commercial summary, workflow context/actions, activity history, documents, SoW/BoQ, then less-frequent Excel/delete actions.
7. **Create/Edit form:** one scroll region, fixed header/footer, progressive nested SoW → BoQ → Item disclosures, with duplicate nested headings removed and existing fields kept in the DOM for the original save pipeline.

### Data semantics

- Default register order is newest project creation date first.
- Optional ordering is available for oldest creation date, longest project age/closed lead time, nearest Target RFS, longest active waiting age, and most urgent follow-up.
- Projects without a valid creation date sort after projects with valid dates.
- Project age is measured from created date to today; closed-project lead time is measured from created date to closed date.
- No Update waiting age is not inferred from project age. It is computed by PostgreSQL from the active `waiting_since` timestamp and returned as `waiting_elapsed_days`.
- Follow-up date distance is computed against the Asia/Jakarta calendar date by PostgreSQL and returned as `follow_up_days_delta`.
- Existing 8-day and 14-day thresholds remain the source of truth. The warning band is 8–13 days; the critical band begins at 14 days.
- EWS/Target RFS state and workflow lifecycle are displayed as distinct concepts.
- Project creation dates are currently stored as dates without a creation timestamp. Same-day ordering cannot be reconstructed more precisely without a separately approved data migration.

### 7 Wastes coverage

| Waste | Final control |
|---|---|
| Waiting | Server-authoritative waiting age, due-date delta, actionable signals, and explicit next action |
| Motion | Quick Update at row level; follow-up/response actions in the workflow panel |
| Transportation | Lead/requester, state, next action, pipeline and commercial context remain in the same project row |
| Overprocessing | Remove duplicated workflow filter, duplicated metrics, repeated Quick Update, and repeated nested form headings |
| Inventory | Category views, priority filter, search, and explicit ordering reduce scanning of unrelated work |
| Defects | Separate EWS from workflow; distinct project age vs waiting age; server-side age semantics and activity history retained |
| Overproduction | Decision-critical fields first; documents, BoQ detail, activity history and infrequent destructive actions disclosed progressively |

### Validation required before the consolidated VPS deployment

- Backend integration tests validate server-authoritative waiting age and Jakarta follow-up day delta.
- Node behavior tests validate newest/oldest ordering, missing dates, lead time, follow-up urgency, waiting-age ordering, and EWS states.
- JavaScript syntax and CSS structure checks pass.
- Browser acceptance checks the whole Projects flow in one session: category + priority + search + sort combinations, row actions, project detail, workflow follow-up/response, Create/Edit, add/remove SoW/BoQ/Item, and preservation of all existing SPH/PIC/document/Excel operations.
- Overview, Team & Load, Leasing, their reports/calculations, and database schema remain outside the scope of this refinement.


## P6 — Focused Edit Item implementation

This implementation replaces the expectation that every item edit must pass through the full Project form.

### Direct Item editing
- Each item row in the Project Detail BoQ table has its own **Edit Item** action.
- The editor shows the selected item plus its Project / SoW / BoQ location.
- Editable fields: product/service, quantity, UoM, vendor, notes, SPH Awal / Unit, SPH Final / Unit, and PIC assignments.
- PIC selection has a search field and a visible selected list; selecting PIC does not rebuild the full dashboard.
- SPH totals and efficiency preview update as quantity or unit price changes.
- Project-level SPH mode remains read-only at item level; the editor explains that prices are controlled at Project level.

### Data safety
- Historical items may have stored SPH totals without unit-price fields. Empty unit price does not overwrite these totals.
- An explicit `Hapus SPH Awal` / `Hapus SPH Final` action is required to clear an existing price total.
- A new unit price recalculates total = quantity × unit price.
- Item save updates only the targeted item in the existing Project → SoW → BoQ → Item structure and uses the existing version-protected `saveAll` path.
- The item editor stays open with the draft visible if save fails; the in-memory project snapshot is restored so an unconfirmed change is not shown as saved.
- Closing an item editor with unsaved edits requires confirmation.
- Item, BoQ, and SoW deletion requires confirmation.

### Full Project form safety
- Project form close, cancel, backdrop click, and page navigation warn about unsaved edits.
- Project form save waits for the server result before closing.
- If save fails, the original in-memory project is restored and the edited draft remains visible in the form.
- Blank legacy SPH unit fields preserve their original totals during full Project form synchronization.
- PIC selection, add, and delete actions preserve the active SoW / BoQ / Item accordion path.

### Reintroduced Project edit action
- The Projects detail Edit Project button uses a delegated click handler so it continues working after dynamic workspace re-rendering. This reintroduces the accepted PR #25 behavior as part of the consolidated Item editor release.

### Automated checks
- Behavioral tests cover legacy SPH preservation, unit-price recalculation, explicit price clearing, zero-price handling, direct item edit actions, PIC context preservation, draft retention, delete confirmations, and Project edit delegation.
- Existing queue ordering / aging tests and PostgreSQL workflow integration tests remain required.
- No database schema, project hierarchy, Leasing, Overview, Team & Load, SPH aggregation, or Excel revision model changes are made.


## Current consolidated PR #28 verification — 2026-12-03

- Project modal disclosure insertion, required-field validation, scope normalization, keyboard/focus handling, search debounce, Overview No Update indicators, Team helper-copy correction, and Quick Update inline validation are implemented on the PR branch.
- Latest verified CI run #65 passes: 42 Node regression tests and 21 Python/PostgreSQL integration tests.
- PostgreSQL integration tests execute workflow routes as the restricted `presourcing_master` role and assert least-privilege access to workflow tables and identity sequences.
- A backup-first production permission-migration runbook is included at `docs/PR28_WORKFLOW_PERMISSION_MIGRATION_RUNBOOK.md`.
- The permission migration has not been applied to the VPS. Browser runtime/responsive acceptance remains pending. PR #28 remains Draft; no merge or deployment has been performed.
