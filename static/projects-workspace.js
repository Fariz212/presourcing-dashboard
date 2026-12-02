(function () {
  'use strict';

  if (typeof render !== 'function' || typeof wireEvents !== 'function' || typeof projects === 'undefined') {
    console.error('Projects workspace enhancement could not initialize: dashboard globals are unavailable.');
    return;
  }

  const baseWireEvents = wireEvents;
  let searchQuery = '';
  let queueFilter = 'all';

  function workflowStatus(project) {
    const labels = { ongoing: 'Ongoing', no_update: 'No Update', win: 'Win', lose: 'Lose' };
    return labels[project.status] || 'Not set';
  }

  function queueMatches(project) {
    if (queueFilter === 'active') return project.status === 'ongoing' || project.status === 'no_update';
    if (queueFilter === 'no_update') return project.status === 'no_update';
    if (queueFilter === 'closed') return project.status === 'win' || project.status === 'lose';
    return true;
  }

  function renderProjects() {
    const query = String(searchQuery || '').trim().toLowerCase();
    const filtered = projects.filter(project => {
      if (filters.priority !== 'all' && project.priority !== filters.priority) return false;
      if (filters.status !== 'all' && project.status !== filters.status) return false;
      if (!queueMatches(project)) return false;
      if (query) {
        const searchable = [project.name, project.requestorName, project.requestorDept, project.leadId]
          .map(value => String(value || '').toLowerCase()).join(' ');
        if (!searchable.includes(query)) return false;
      }
      return true;
    });

    const total = projects.length;
    const active = projects.filter(project => project.status === 'ongoing' || project.status === 'no_update').length;
    const waiting = projects.filter(project => project.status === 'no_update').length;
    const closed = projects.filter(project => project.status === 'win' || project.status === 'lose').length;
    const tabs = [
      ['all', 'All Projects', total],
      ['active', 'Active', active],
      ['no_update', 'No Update', waiting],
      ['closed', 'Closed', closed]
    ].map(([key, label, amount]) =>
      `<button type='button' class='project-queue-tab ${queueFilter === key ? 'active' : ''}' data-project-queue='${key}' aria-pressed='${queueFilter === key}'>${label}<strong>${amount}</strong></button>`
    ).join('');

    let rows = '';
    if (!filtered.length) {
      rows = `<tr><td colspan='8'><div class='empty'>Tidak ada project yang cocok dengan pencarian atau filter ini.</div></td></tr>`;
    } else {
      rows = filtered.map(project => {
        const sph = projectSph(project);
        const efficiency = efficiencyPct(sph.awal, sph.final);
        const expanded = String(openProjectId) === String(project.id);
        const workflow = workflowStatus(project);
        const pipeline = escAttr(project.pipelineStage) || '-';
        const progress = Number(project.progressPct) || 0;
        const row = `
          <tr class='proj-row ${expanded ? 'is-expanded' : ''}' data-open='${escAttr(project.id)}' aria-expanded='${expanded}'>
            <td><div class='project-row-name'>${escAttr(project.name) || 'Untitled project'}</div><div class='project-row-meta'>${project.leadId ? 'Lead: ' + escAttr(project.leadId) : 'Lead belum ditentukan'}</div></td>
            <td>${escAttr(project.requestorName) || '—'}<span class='project-row-meta'>${escAttr(project.requestorDept) || '—'}</span></td>
            <td>${badgeStatus(getDynamicStatus(project))}<span class='project-row-meta project-workflow-${escAttr(project.status || 'unknown')}'>Workflow: ${workflow}</span></td>
            <td><span class='project-pipeline-label'>${pipeline}</span><span class='project-row-meta'>${progress}%</span></td>
            <td class='num mono'>${fmtIdr(sph.awal)}</td>
            <td class='num mono'>${fmtIdr(sph.final)}</td>
            <td class='num mono'>${fmtPct(efficiency)}</td>
            <td class='project-row-actions'><span class='project-duration'>${durationDays(project)} hari</span><button type='button' class='mini-btn' data-workflow-quick='${escAttr(project.id)}'>Quick Update</button><span class='project-open-indicator'>${expanded ? 'Tutup detail ↑' : 'Buka detail ↓'}</span></td>
          </tr>`;
        return row + (expanded ? `<tr class='project-detail-row'><td colspan='8'>${renderProjectDetail(project)}</td></tr>` : '');
      }).join('');
    }

    return `
      <section class='projects-workspace' aria-label='Project work queue'>
        <div class='projects-workspace-head'>
          <div><div class='projects-eyebrow'>MATERIAL &amp; SERVICES</div><h2>Project Work Queue</h2><p>Temukan project yang perlu ditinjau dan lanjutkan tindakan dari satu tempat.</p></div>
          <button class='btn-primary' id='btn-new-project'>+ Project baru</button>
        </div>
        <div class='project-queue-summary' aria-label='Ringkasan project'>
          <div class='project-summary-item'><span>Total Projects</span><strong>${total}</strong></div>
          <div class='project-summary-item'><span>Active</span><strong>${active}</strong></div>
          <div class='project-summary-item'><span>No Update</span><strong>${waiting}</strong></div>
          <div class='project-summary-item'><span>Closed</span><strong>${closed}</strong></div>
        </div>
        <div class='panel project-register-panel'>
          <div class='project-register-toolbar'><div class='project-queue-tabs' role='group' aria-label='Filter project'>${tabs}</div>
            <div class='project-register-controls'>
              <label class='project-search'><span aria-hidden='true'>⌕</span><input id='project-search' type='search' value='${escAttr(searchQuery)}' placeholder='Cari project, pemohon, atau lead…' autocomplete='off' aria-label='Cari project'></label>
              <select id='f-priority' aria-label='Filter prioritas'><option value='all'>Semua prioritas</option><option value='Urgent'>Urgent</option><option value='High'>High</option><option value='Medium'>Medium</option></select>
              <select id='f-status' aria-label='Filter status'><option value='all'>Semua workflow</option><option value='ongoing'>Ongoing</option><option value='no_update'>No Update</option><option value='win'>Win</option><option value='lose'>Lose</option></select>
            </div>
          </div>
          <div class='project-register-result'><strong>${filtered.length}</strong> dari <strong>${total}</strong> project ditampilkan</div>
          <div class='panel-body project-register-table-wrap'><table class='project-register-table'>
            <thead><tr><th>Project</th><th>Pemohon</th><th>Status / Workflow</th><th>Tahap Pipeline</th><th class='num'>SPH Awal</th><th class='num'>SPH Final</th><th class='num'>Efficiency</th><th>Durasi / Aksi</th></tr></thead>
            <tbody>${rows}</tbody>
          </table></div>
        </div>
      </section>`;
  }

  window.renderProjects = renderProjects;

  window.wireEvents = function () {
    baseWireEvents();
    document.querySelectorAll('[data-project-queue]').forEach(button => {
      button.onclick = () => { queueFilter = button.dataset.projectQueue || 'all'; render(); };
    });
    const search = document.getElementById('project-search');
    if (search) {
      search.oninput = () => {
        searchQuery = search.value;
        const cursor = search.selectionStart;
        render();
        const refreshed = document.getElementById('project-search');
        if (refreshed) { refreshed.focus(); refreshed.setSelectionRange(cursor, cursor); }
      };
    }
  };

  console.info('Projects Work Queue enhancement loaded. Overview and Team & Load renderers are unchanged.');
})();