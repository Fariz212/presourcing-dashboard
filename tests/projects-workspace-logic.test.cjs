const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');

const sourcePath = path.join(__dirname, '..', 'static', 'projects-workspace.js');
const source = fs.readFileSync(sourcePath, 'utf8');
const start = source.indexOf("  let queueSort = 'newest';");
const end = source.indexOf('  function renderProjects() {', start);

assert.notEqual(start, -1, 'queue helper block must exist');
assert.notEqual(end, -1, 'queue renderer boundary must exist');

const context = vm.createContext({});
const helperSource = source.slice(start, end) + '\nglobalThis.__queueTest = {' +
  'jakartaDayIndex, formatQueueDate, projectElapsedDays, waitingElapsedDays, ' +
  'followUpDelta, followUpLabel, projectEwsState, sortProjectQueue, ' +
  'setSort(value) { queueSort = value; },' +
  'setWorkflowQueue(value) { workflowQueue = value; }' +
  '};\n';
vm.runInContext(helperSource, context, { filename: 'projects-workspace-queue-helpers.js' });
const api = context.__queueTest;

function dayString(offset) {
  const today = api.jakartaDayIndex(new Date());
  return new Date((today + offset) * 86400000).toISOString().slice(0, 10);
}

test('default ordering is newest project first and missing creation dates stay last', () => {
  api.setSort('newest');
  const projects = [
    { id: 'old', name: 'Older', createdAt: dayString(-40) },
    { id: 'new', name: 'Newest', createdAt: dayString(-1) },
    { id: 'unknown', name: 'Unknown date', createdAt: null }
  ];
  assert.deepEqual(Array.from(api.sortProjectQueue(projects), item => item.id), ['new', 'old', 'unknown']);
});

test('oldest ordering is chronological and missing dates stay last', () => {
  api.setSort('oldest');
  const projects = [
    { id: 'new', name: 'Newest', createdAt: dayString(-1) },
    { id: 'unknown', name: 'Unknown', createdAt: null },
    { id: 'old', name: 'Oldest', createdAt: dayString(-40) }
  ];
  assert.deepEqual(Array.from(api.sortProjectQueue(projects), item => item.id), ['old', 'new', 'unknown']);
});

test('age ordering uses closed lead time for completed projects', () => {
  api.setSort('age');
  const projects = [
    { id: 'short', name: 'Short', createdAt: dayString(-12), closedAt: dayString(-3) },
    { id: 'long', name: 'Long', createdAt: dayString(-50), closedAt: dayString(-5) }
  ];
  assert.deepEqual(Array.from(api.sortProjectQueue(projects), item => item.id), ['long', 'short']);
  assert.equal(api.projectElapsedDays(projects[1]), 45);
});

test('waiting and follow-up sorts use server-provided queue metrics', () => {
  api.setWorkflowQueue(new Map([
    ['due-late', { waiting_elapsed_days: 16, follow_up_days_delta: -3 }],
    ['due-today', { waiting_elapsed_days: 9, follow_up_days_delta: 0 }],
    ['scheduled', { waiting_elapsed_days: 8, follow_up_days_delta: 4 }]
  ]));
  const projects = [
    { id: 'scheduled', name: 'Scheduled', createdAt: dayString(-20) },
    { id: 'due-today', name: 'Due today', createdAt: dayString(-10) },
    { id: 'due-late', name: 'Overdue', createdAt: dayString(-4) }
  ];
  api.setSort('waiting');
  assert.deepEqual(Array.from(api.sortProjectQueue(projects), item => item.id), ['due-late', 'due-today', 'scheduled']);
  api.setSort('followup');
  assert.deepEqual(Array.from(api.sortProjectQueue(projects), item => item.id), ['due-late', 'due-today', 'scheduled']);
});

test('waiting age is server-authoritative and follow-up labels are unambiguous', () => {
  assert.equal(api.waitingElapsedDays({ waiting_elapsed_days: 12 }), 12);
  assert.equal(api.waitingElapsedDays({ waiting_elapsed_days: null }), null);
  assert.equal(api.followUpLabel({ next_follow_up_at: dayString(-2), follow_up_days_delta: -2 }), 'Terlambat 2 hari');
  assert.equal(api.followUpLabel({ next_follow_up_at: dayString(0), follow_up_days_delta: 0 }), 'Jatuh tempo hari ini');
  assert.match(api.followUpLabel({ next_follow_up_at: dayString(3), follow_up_days_delta: 3 }), /^Dalam 3 hari/);
  assert.equal(api.followUpLabel({ next_follow_up_at: null, follow_up_days_delta: null }), 'Follow-up belum dijadwalkan');
});

test('EWS uses Jakarta calendar day and distinguishes missing target from overdue', () => {
  const missing = api.projectEwsState({ status: 'ongoing', targetRfs: null });
  assert.equal(missing.label, 'Target RFS belum diisi');
  assert.equal(missing.tone, 'missing');
  const overdue = api.projectEwsState({ status: 'ongoing', targetRfs: dayString(-2) });
  assert.equal(overdue.label, 'Overdue 2 hari');
  assert.equal(overdue.tone, 'critical');
  const completed = api.projectEwsState({ status: 'win', targetRfs: dayString(5) });
  assert.equal(completed.label, 'Selesai');
  assert.equal(completed.tone, 'complete');
});

test('Edit Project detail action is bound through delegated click handling', () => {
  assert.match(source, /data-project-edit-open/);
  assert.match(source, /document\.addEventListener\('click', event =>/);
  assert.match(source, /\\}, true\\);/);
  assert.match(source, /event\.target\.closest\('\[data-project-edit-open\]'\)/);
  assert.match(source, /projects\.find\(item => String\(item\.id\) === projectId\)/);
  assert.match(source, /openProjectModal\(project\.id\)/);
});
