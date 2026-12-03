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

const wrapStart = source.indexOf('  function wrapDisclosureNode(');
const wrapEnd = source.indexOf('\n  function applyProjectFormDisclosures(', wrapStart);
assert.notEqual(wrapStart, -1, 'safe disclosure wrapper helper must exist');
assert.notEqual(wrapEnd, -1, 'safe disclosure wrapper helper boundary must exist');
const wrapContext = vm.createContext({});
vm.runInContext(source.slice(wrapStart, wrapEnd) + '\nglobalThis.__wrapDisclosureNode = wrapDisclosureNode;', wrapContext);

class FakeNode {
  constructor(name) { this.name = name; this.children = []; this.parentNode = null; }
  insertBefore(node, reference) {
    const index = this.children.indexOf(reference);
    if (index < 0 || reference.parentNode !== this) throw new Error('NotFoundError');
    if (node.parentNode) {
      const oldIndex = node.parentNode.children.indexOf(node);
      if (oldIndex >= 0) node.parentNode.children.splice(oldIndex, 1);
    }
    const insertAt = this.children.indexOf(reference);
    this.children.splice(insertAt, 0, node);
    node.parentNode = this;
  }
  append(node) {
    if (node.parentNode) {
      const oldIndex = node.parentNode.children.indexOf(node);
      if (oldIndex >= 0) node.parentNode.children.splice(oldIndex, 1);
    }
    this.children.push(node);
    node.parentNode = this;
  }
}

function dayString(offset) {
  const today = api.jakartaDayIndex(new Date());
  return new Date((today + offset) * 86400000).toISOString().slice(0, 10);
}

test('disclosure wrapper is inserted before its existing node is moved', () => {
  const parent = new FakeNode('parent');
  const content = new FakeNode('content');
  const wrapper = new FakeNode('details');
  parent.append(content);

  const result = wrapContext.__wrapDisclosureNode(parent, content, wrapper);

  assert.equal(result, wrapper);
  assert.deepEqual(parent.children, [wrapper]);
  assert.deepEqual(wrapper.children, [content]);
  assert.equal(content.parentNode, wrapper);
});

test('all SoW, BoQ and Item disclosures use the safe wrapper sequence', () => {
  assert.match(source, /wrapDisclosureNode\(boq, item, itemDetails\)/);
  assert.match(source, /wrapDisclosureNode\(sow, boq, boqDetails\)/);
  assert.match(source, /wrapDisclosureNode\(itemContainer, sow, sowDetails\)/);
});

test('workflow queue refresh does not rerender over an open modal', () => {
  const guardedRenders = source.match(/activeTab === 'projects' && !modal\) render\(\);/g) || [];
  assert.equal(guardedRenders.length, 2, 'success and error refresh paths must preserve an open modal');
});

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


const scriptSource = fs.readFileSync(path.join(__dirname, '..', 'static', 'script.js'), 'utf8');
const workflowSource = fs.readFileSync(path.join(__dirname, '..', 'static', 'project-workflow.js'), 'utf8');

test('Overview surfaces No Update count and label without changing health categories', () => {
  assert.match(scriptSource, /const ongoingProjects = projects\.filter\(p => p\.status === 'ongoing'\)\.length/);
  assert.match(scriptSource, /const noUpdateProjects = projects\.filter\(p => p\.status === 'no_update'\)\.length/);
  assert.match(scriptSource, /exec-no-update-badge/);
  assert.match(scriptSource, /<div class="exec-kpi-meta">\$\{ongoingProjects\} Ongoing · \$\{noUpdateProjects\} No Update<\/div>/);
  assert.match(scriptSource, /const statusLabels = \['On Track', 'At Risk', 'Overdue', 'Completed', 'Planned'\]/);
  assert.match(scriptSource, /const totalProj = projects\.length/);
});

const priceStart = source.indexOf('  function resolveItemPriceState(');
const priceEnd = source.indexOf('  function cloneWorkspaceValue(', priceStart);
assert.notEqual(priceStart, -1, 'item price compatibility helper must exist');
assert.notEqual(priceEnd, -1, 'item price helper boundary must exist');
const priceContext = vm.createContext({});
vm.runInContext(source.slice(priceStart, priceEnd) + '\nglobalThis.__resolveItemPriceState = resolveItemPriceState;', priceContext);

test('blank legacy unit price preserves the previously stored total', () => {
  const result = priceContext.__resolveItemPriceState('', 4, 1250000, false);
  assert.equal(result.unit, null);
  assert.equal(result.total, 1250000);
});

test('entering a unit price recalculates total using quantity', () => {
  const result = priceContext.__resolveItemPriceState('250000', 4, 1250000, false);
  assert.equal(result.unit, 250000);
  assert.equal(result.total, 1000000);
});

test('explicit clear action is the only way to clear an existing SPH total', () => {
  const result = priceContext.__resolveItemPriceState('', 4, 1250000, true);
  assert.equal(result.unit, null);
  assert.equal(result.total, null);
});

test('zero unit price is valid and produces zero total', () => {
  const result = priceContext.__resolveItemPriceState('0', 4, 1250000, false);
  assert.equal(result.unit, 0);
  assert.equal(result.total, 0);
});

test('each BoQ item has a direct Edit Item action using project and nested item identity', () => {
  assert.match(source, /data-project-item-edit/);
  assert.match(source, /data-project-id=/);
  assert.match(source, /data-sow-index=/);
  assert.match(source, /data-boq-index=/);
  assert.match(source, /data-item-index=/);
  assert.match(source, /openProjectItemEditor\(/);
});

test('single-item editor supports PIC search, dirty-close protection and save rollback', () => {
  assert.match(source, /pw-item-editor-pic-search/);
  assert.match(source, /Perubahan Item belum disimpan/);
  assert.match(source, /if \(!saved\) \{/);
  assert.match(source, /projects\[projectIndex\] = before/);
  assert.match(source, /data-item-editor-delete/);
  assert.match(source, /Hapus item '/);
});

test('whole Project editor protects drafts and confirms nested deletions', () => {
  assert.match(source, /Ada perubahan Project yang belum disimpan/);
  assert.match(source, /projectFormDirty = true/);
  assert.match(source, /Hapus item '/);
  assert.match(source, /Hapus BoQ '/);
  assert.match(source, /Hapus SoW '/);
  assert.match(source, /const saved = await saveAll\(\);/);
  assert.match(source, /if \(!saved\) \{/);
});

test('legacy project form sync does not overwrite old SPH totals when unit field is blank', () => {
  assert.match(scriptSource, /if \(unitPrice != null\) item\.sphAwal = calculateUiSphTotal/);
  assert.match(scriptSource, /if \(unitPrice != null\) item\.sphFinal = calculateUiSphTotal/);
});

test('Projects detail Edit Project button has a delegated click route', () => {
  assert.match(source, /data-project-edit-open/);
  assert.match(source, /document\.addEventListener\('click', event =>/);
  assert.match(source, /openProjectModal\(project\.id\)/);
});

test('nested PIC selection keeps the matching SoW, BoQ and Item open', () => {
  assert.match(source, /document\.querySelectorAll\('\[data-pic\]'\)/);
  assert.match(source, /return \{ type: 'item', si, bi, ii \}/);
  assert.match(source, /pending && pending\.type === 'item' && pending\.si === si && pending\.bi === bi && pending\.ii === ii/);
});

test('item editor saves only after saveAll succeeds and keeps draft on failure', () => {
  assert.match(source, /const saved = await saveAll\(\);/);
  assert.match(source, /if \(!saved\) \{/);
  assert.match(source, /projects\[projectIndex\] = before/);
  assert.match(source, /Belum tersimpan\. Draft tetap disimpan di editor ini/);
});

test('item deletion requires explicit confirmation', () => {
  assert.match(source, /Hapus item '/);
  assert.match(source, /deleteProjectItemFromEditor/);
  assert.match(source, /window\.confirm\("Hapus item '/);
});


const helperStart = source.indexOf('  function projectRequiredFieldError(');
const helperEnd = source.indexOf('  function findProjectItem(', helperStart);
assert.notEqual(helperStart, -1, 'Project form and scope validation helpers must exist');
assert.notEqual(helperEnd, -1, 'Project form helper boundary must exist');
const projectFormContext = vm.createContext({});
const projectFormSource = source.slice(helperStart, helperEnd) +
  '\nglobalThis.__projectFormTest = { projectRequiredFieldError, scopeItemHasContent, scopeItemChanged, normalizeProjectScopeTree, normalizeProjectScopeForSave };\n';
vm.runInContext(projectFormSource, projectFormContext, { filename: 'projects-workspace-form-helpers.js' });
const projectFormApi = projectFormContext.__projectFormTest;

test('new Project requires Name, Requestor and Department', () => {
  assert.equal(projectFormApi.projectRequiredFieldError({}, true, {}).id, 'm-name');
  assert.equal(projectFormApi.projectRequiredFieldError({ name: 'Project A' }, true, {}).id, 'm-req-name');
  assert.equal(projectFormApi.projectRequiredFieldError({ name: 'Project A', requestorName: 'User' }, true, {}).id, 'm-req-dept');
  assert.equal(projectFormApi.projectRequiredFieldError({
    name: 'Project A', requestorName: 'User', requestorDept: 'Procurement'
  }, true, {}), null);
});

test('editing legacy Projects does not require unchanged missing fields', () => {
  const initial = { name: 'Legacy Project', requestorName: '', requestorDept: '' };
  assert.equal(projectFormApi.projectRequiredFieldError(initial, false, initial), null);
  assert.equal(projectFormApi.projectRequiredFieldError({
    name: '', requestorName: '', requestorDept: ''
  }, false, initial).id, 'm-name');
});

test('scope normalization removes untouched default SoW/BoQ/Item placeholders', () => {
  const result = projectFormApi.normalizeProjectScopeTree([{
    id: 's1', name: '', boqs: [{
      id: 'b1', name: '', items: [{ id: 'i1', product: '', qty: 1, picIds: [] }]
    }]
  }], []);
  assert.equal(result.error, null);
  assert.deepEqual(Array.from(result.sows), []);
});

test('scope normalization retains a complete new SoW, BoQ and Item', () => {
  const result = projectFormApi.normalizeProjectScopeTree([{
    id: 's1', name: 'Network Expansion', boqs: [{
      id: 'b1', name: 'Network Equipment', items: [{
        id: 'i1', product: 'Core Switch', qty: 2, uom: 'Unit', picIds: []
      }]
    }]
  }], []);
  assert.equal(result.error, null);
  assert.equal(result.sows[0].boqs[0].items[0].product, 'Core Switch');
});

test('partially completed scope rows require their missing hierarchy names', () => {
  const itemWithoutProduct = projectFormApi.normalizeProjectScopeTree([{
    id: 's1', name: 'Scope A', boqs: [{
      id: 'b1', name: 'BoQ A', items: [{ id: 'i1', product: '', notes: 'Needs a product name', qty: 1 }]
    }]
  }], []);
  assert.match(itemWithoutProduct.error.message, /Nama produk/);
  assert.match(itemWithoutProduct.error.selector, /it-product/);

  const boqWithoutItem = projectFormApi.normalizeProjectScopeTree([{
    id: 's1', name: 'Scope A', boqs: [{
      id: 'b1', name: 'BoQ A', items: [{ id: 'i1', product: '', qty: 1 }]
    }]
  }], []);
  assert.match(boqWithoutItem.error.message, /minimal satu item/);
});

test('new nested scope entries require SoW and BoQ labels when descendants are populated', () => {
  const missingSowName = projectFormApi.normalizeProjectScopeTree([{
    id: 's1', name: '', boqs: [{
      id: 'b1', name: 'BoQ A', items: [{ id: 'i1', product: 'Switch', qty: 1 }]
    }]
  }], []);
  assert.match(missingSowName.error.message, /Scope of Work/);
  assert.match(missingSowName.error.selector, /sow-name/);

  const missingBoqName = projectFormApi.normalizeProjectScopeTree([{
    id: 's1', name: 'Scope A', boqs: [{
      id: 'b1', name: '', items: [{ id: 'i1', product: 'Switch', qty: 1 }]
    }]
  }], []);
  assert.match(missingBoqName.error.message, /Nama BoQ/);
  assert.match(missingBoqName.error.selector, /boq-name/);
});

test('unchanged incomplete legacy scope records remain editable', () => {
  const legacy = [{
    id: 's1', name: '', boqs: [{
      id: 'b1', name: '', items: [{ id: 'i1', product: '', notes: 'Legacy note', qty: 1 }]
    }]
  }];
  const result = projectFormApi.normalizeProjectScopeTree(legacy, legacy);
  assert.equal(result.error, null);
  assert.equal(result.sows.length, 1);
  assert.equal(result.sows[0].boqs[0].items[0].notes, 'Legacy note');
});

test('main Project modal has dialog semantics, keyboard containment and labelled fields', () => {
  assert.match(source, /setAttribute\('role', 'dialog'\)/);
  assert.match(source, /setAttribute\('aria-modal', 'true'\)/);
  assert.match(source, /event\.key === 'Escape'/);
  assert.match(source, /event\.key !== 'Tab'/);
  assert.match(source, /restoreProjectModalFocus\(\)/);
  assert.match(source, /projectModalOpenerProjectId/);
  assert.match(source, /data-edit-project.*data-project-edit-open|data-project-edit-open.*data-edit-project/);
  assert.match(scriptSource, /<label class="required-mark" for="m-name">/);
  assert.match(scriptSource, /<label class="required-mark" for="m-req-name">/);
  assert.match(scriptSource, /<label class="required-mark" for="m-req-dept">/);
});

test('Project search rerender is debounced and preserves input cursor', () => {
  assert.match(source, /window\.setTimeout\(\(\) => \{/);
  assert.match(source, /\}, 180\)/);
  assert.match(source, /setSelectionRange\(selection, selection\)/);
});

test('pending Project search rerender is cancelled when a modal opens or the user leaves Projects', () => {
  const searchHandlerStart = source.indexOf("search.oninput = () => {");
  const searchHandlerEnd = source.indexOf("\n      };", searchHandlerStart);
  assert.notEqual(searchHandlerStart, -1);
  assert.notEqual(searchHandlerEnd, -1);
  const searchHandler = source.slice(searchHandlerStart, searchHandlerEnd);
  assert.match(searchHandler, /if \(!current \|\| \(typeof activeTab !== 'undefined' && activeTab !== 'projects'\) \|\| modal\)/);
  assert.match(searchHandler, /searchRenderTimer = null;\s+return;/);
  assert.match(searchHandler, /const selection = current\.selectionStart;/);
});

test('Team workload helper text includes both Ongoing and No Update', () => {
  assert.match(scriptSource, /Project berstatus Ongoing dan No Update/);
});


test('changing Qty alone is treated as intentional scope content, not an empty placeholder', () => {
  const result = projectFormApi.normalizeProjectScopeTree([{
    id: 's1', name: 'Scope A', boqs: [{
      id: 'b1', name: 'BoQ A', items: [{ id: 'i1', product: '', qty: 4 }]
    }]
  }], []);
  assert.match(result.error.message, /Nama produk/);
  assert.match(result.error.selector, /it-product/);
});

test('new or changed Qty must be a finite non-negative number', () => {
  const invalid = projectFormApi.normalizeProjectScopeTree([{
    id: 's1', name: 'Scope A', boqs: [{
      id: 'b1', name: 'BoQ A', items: [{ id: 'i1', product: 'Switch', qty: -1 }]
    }]
  }], []);
  assert.match(invalid.error.message, /Qty harus/);
  assert.match(invalid.error.selector, /it-qty/);

  const validZero = projectFormApi.normalizeProjectScopeTree([{
    id: 's1', name: 'Scope A', boqs: [{
      id: 'b1', name: 'BoQ A', items: [{ id: 'i1', product: 'Switch', qty: 0 }]
    }]
  }], []);
  assert.equal(validZero.error, null);
  assert.equal(validZero.sows[0].boqs[0].items[0].qty, 0);
});

test('unchanged legacy Qty values are not newly rejected during scope edits', () => {
  const legacy = [{
    id: 's1', name: 'Legacy Scope', boqs: [{
      id: 'b1', name: 'Legacy BoQ', items: [{ id: 'i1', product: 'Legacy service', qty: null }]
    }]
  }];
  const result = projectFormApi.normalizeProjectScopeTree(legacy, legacy);
  assert.equal(result.error, null);
  assert.equal(result.sows[0].boqs[0].items[0].qty, null);
});

test('Manual Total Project does not validate or persist the hidden default scope on create', () => {
  const hiddenIncompleteScope = [{
    id: 's1', name: 'Hidden Scope', boqs: [{
      id: 'b1', name: '', items: [{ id: 'i1', product: '', notes: 'hidden draft', qty: 1 }]
    }]
  }];
  const result = projectFormApi.normalizeProjectScopeForSave({
    sphMode: 'project',
    sows: hiddenIncompleteScope
  }, true, []);
  assert.equal(result.error, null);
  assert.deepEqual(Array.from(result.sows), []);
});

test('Manual Total Project preserves existing hidden legacy scope on edit', () => {
  const legacy = [{
    id: 's1', name: '', boqs: [{
      id: 'b1', name: '', items: [{ id: 'i1', product: '', notes: 'legacy detail', qty: null }]
    }]
  }];
  const result = projectFormApi.normalizeProjectScopeForSave({
    sphMode: 'project',
    sows: legacy
  }, false, legacy);
  assert.equal(result.error, null);
  assert.equal(result.sows, legacy);
});

test('scope validation exposes field-level accessibility feedback and clears it on correction', () => {
  assert.match(source, /setAttribute\('aria-invalid', 'true'\)/);
  assert.match(source, /setAttribute\('data-pw-scope-invalid', 'true'\)/);
  assert.match(source, /function clearProjectScopeError\(\)/);
  assert.match(source, /target\.removeAttribute\('aria-invalid'\)/);
  assert.match(source, /clearProjectScopeError\(\);/);
});


test('Quick Update and Edit Project use the same canonical project status and refresh after save', () => {
  assert.match(workflowSource, /const initialStatus = \['ongoing', 'no_update', 'win', 'lose'\]\.includes\(project\.status\)/);
  assert.match(workflowSource, /payload\.status = status/);
  assert.match(workflowSource, /endpoint = 'quick-update'/);
  assert.match(workflowSource, /const refreshed = await loadAll\(\)/);
  assert.match(scriptSource, /d\.status = val\('m-status'\)/);
  assert.match(scriptSource, /No Update \(gunakan Quick Update\)/);
});


const workflowValidationStart = workflowSource.indexOf('function quickUpdateValidationError(');
const workflowValidationEnd = workflowSource.indexOf('\nfunction workflowLabel(', workflowValidationStart);
assert.notEqual(workflowValidationStart, -1, 'Quick Update validation helper must exist');
assert.notEqual(workflowValidationEnd, -1, 'Quick Update validation helper boundary must exist');
const workflowValidationContext = vm.createContext({});
vm.runInContext(
  workflowSource.slice(workflowValidationStart, workflowValidationEnd) +
  '\nglobalThis.__workflowValidation = { quickUpdateValidationError, followUpValidationError };',
  workflowValidationContext,
  { filename: 'project-workflow-validation.js' }
);
const workflowValidation = workflowValidationContext.__workflowValidation;

test('Quick Update only requires waiting context for No Update', () => {
  assert.equal(workflowValidation.quickUpdateValidationError('ongoing', '', '', ''), null);
  assert.equal(workflowValidation.quickUpdateValidationError('win', '', '', ''), null);
  assert.equal(
    workflowValidation.quickUpdateValidationError('no_update', '', '', '').fieldId,
    'wf-waiting-stage'
  );
  assert.equal(
    workflowValidation.quickUpdateValidationError('no_update', 'after_rfi', '', '').fieldId,
    'wf-waiting-for'
  );
  assert.equal(
    workflowValidation.quickUpdateValidationError('no_update', 'after_rfi', 'other', '').fieldId,
    'wf-waiting-other'
  );
  assert.equal(
    workflowValidation.quickUpdateValidationError('no_update', 'after_rfi', 'customer', ''),
    null
  );
});

test('Follow-up validates summary and date before sending a request', () => {
  assert.equal(workflowValidation.followUpValidationError('', '2026-12-05').fieldId, 'wf-note');
  assert.equal(workflowValidation.followUpValidationError('Already emailed sales', '').fieldId, 'wf-next-date');
  assert.equal(workflowValidation.followUpValidationError('Already emailed sales', '2026-12-05'), null);
});

test('Quick Update modal is accessible and shows API validation errors inline', () => {
  assert.match(workflowSource, /role="dialog" aria-modal="true" aria-labelledby="wf-modal-title"/);
  assert.match(workflowSource, /event\.key === 'Escape'/);
  assert.match(workflowSource, /event\.key !== 'Tab'/);
  assert.match(workflowSource, /restoreWorkflowModalFocus\(\)/);
  assert.match(workflowSource, /class="pw-workflow-form-error" id="wf-error" role="alert"/);
  assert.match(workflowSource, /showWorkflowError\(error\.message/);
  assert.match(workflowSource, /rememberWorkflowModalOpener\(button, button\.dataset\.workflowQuick\)/);
  assert.match(workflowSource, /label for="wf-waiting-stage"/);
});

test('scope validation parses aria-describedby IDs as whitespace-separated tokens', () => {
  const whitespaceTokenSplit = ".split(/\\s+/)";
  const occurrences = source.split(whitespaceTokenSplit).length - 1;
  assert.equal(occurrences, 2, 'show and clear scope errors must both split described-by ID lists');
});
