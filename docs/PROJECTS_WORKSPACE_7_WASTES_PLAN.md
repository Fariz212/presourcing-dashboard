# Projects Workspace — 7 Wastes Redesign

## Scope contract

This work redesigns the Presourcing **Projects** workspace only.

### Frozen areas — do not modify
- Overview page: UI, reports, KPI definitions, calculations, charts, and rendering.
- Team & Load page: UI, workload calculations, filters, and reports.
- Leasing module and its database.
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
2. Work-queue filters: All, Action Required, No Update, Follow-up Due, Active, Closed.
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

- P1 — Projects register: search, work-queue navigation, compact hierarchy, preserve existing data and actions.
- P2 — Project workspace: reorganize detail into clear sections and progressive disclosure.
- P3 — Workflow integration: make waiting/follow-up state visible in the register using a safe, bounded read path; no speculative client-side status inference.
- P4 — Validation: regression checks for Projects, workflow APIs, Excel/BoQ actions, and explicit checks that Overview and Team & Load outputs remain unchanged.

## Acceptance gates

- No edits to Overview rendering/calculation functions.
- No edits to Team & Load rendering/calculation functions.
- No Leasing files, routes, database, or service changes.
- No schema changes unless separately justified and reviewed.
- Existing projects, SoW, BoQ, Item, SPH, PIC, documents, and workflow history remain intact.
- No destructive Git operations or broad data resets.
- UI changes are limited to the Projects tab and its styles/events.
