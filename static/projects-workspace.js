(function () {
  'use strict';

  if (typeof render !== 'function' || typeof wireEvents !== 'function' || typeof projects === 'undefined') {
    console.error('Projects workspace enhancement could not initialize: dashboard globals are unavailable.');
    return;
  }

  const baseWireEvents = wireEvents;
  let searchQuery = '';
  let queueFilter = 'all';
  let workflowQueue = new Map();
  let workflowQueueSummary = { action_required_count: 0, follow_up_due_count: 0, critical_count: 0, warning_count: 0 };
  let workflowQueueLoaded = false;
  let workflowQueueError = '';
  let workflowQueueTruncated = false;
  let workflowQueuePromise = null;

  function refreshWorkflowQueue(force = false) {
    if (workflowQueuePromise) return workflowQueuePromise;
    if (workflowQueueLoaded && !force) return Promise.resolve(true);
    workflowQueueError = '';
    workflowQueueTruncated = false;
    workflowQueuePromise = fetch('/api/presourcing/workflow-queue', { cache: 'no-store' })
      .then(async response => {
        const result = await response.json().catch(() => ({}));
        if (!response.ok || result.success !== true) throw new Error(result.message || ('Workflow queue unavailable (HTTP ' + response.status + ').'));
        workflowQueue = new Map((Array.isArray(result.items) ? result.items : []).map(item => [String(item.project_id), item]));
        workflowQueueSummary = result.summary || workflowQueueSummary;
        workflowQueueLoaded = true;
        workflowQueueTruncated = Boolean(result.has_more);
        workflowQueueError = '';
        if (typeof activeTab !== 'undefined' && activeTab === 'projects') render();
        return true;
      })
      .catch(error => {
        workflowQueueError = error.message || 'Gagal memuat ringkasan follow-up.';
        workflowQueueLoaded = false;
        if (typeof activeTab !== 'undefined' && activeTab === 'projects') render();
        return false;
      })
      .finally(() => { workflowQueuePromise = null; });
    return workflowQueuePromise;
  }

  function waitingForLabel(item) {
    const labels = { presales: 'Presales', sales: 'Sales', customer: 'Customer', internal_presourcing: 'Internal Presourcing', other: item && item.waiting_for_other ? item.waiting_for_other : 'Other' };
    return item ? (labels[item.waiting_for] || 'Pihak belum diketahui') : '';
  }
  function workflowStatus(project) {
    const labels = { ongoing: 'Ongoing', no_update: 'No Update', win: 'Win', lose: 'Lose' };
    return labels[project.status] || 'Not set';
  }

  function queueMatches(project) {
    if (queueFilter === 'action_required') return project.status === 'no_update';
    if (queueFilter === 'follow_up_due') {
      const context = workflowQueue.get(String(project.id));
      return Boolean(context && context.follow_up_due);
    }
    if (queueFilter === 'active') return project.status === 'ongoing' || project.status === 'no_update';
    if (queueFilter === 'closed') return project.status === 'win' || project.status === 'lose';
    return true;
  }

  function renderProjects() {
    if (!workflowQueueLoaded && !workflowQueuePromise) refreshWorkflowQueue();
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
    const due = Number(workflowQueueSummary.follow_up_due_count) || 0;
    const dueLabel = workflowQueueLoaded ? due : '…';
    const tabs = [
      ['all', 'All Projects', total, false],
      ['action_required', 'Action Required', waiting, false],
      ['follow_up_due', 'Follow-up Due', dueLabel, !workflowQueueLoaded],
      ['active', 'Active', active, false],
      ['closed', 'Closed', closed, false]
    ].map(([key, label, amount, disabled]) =>
      `<button type='button' class='project-queue-tab ${queueFilter === key ? 'active' : ''}' data-project-queue='${key}' aria-pressed='${queueFilter === key}' ${disabled ? 'disabled' : ''}>${label}<strong>${amount}</strong></button>`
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
        const queueContext = workflowQueue.get(String(project.id));
        const queueMetaLine = queueContext
          ? waitingForLabel(queueContext) + ' · ' + (queueContext.follow_up_due ? 'Follow-up due ' + workflowDate(queueContext.next_follow_up_at, false) : queueContext.next_follow_up_at ? 'Next follow-up ' + workflowDate(queueContext.next_follow_up_at, false) : 'Follow-up belum dijadwalkan')
          : project.status === 'no_update' ? (workflowQueueLoaded ? 'Waiting context belum ditemukan' : 'Memuat waiting context…') : '';
        const pipeline = escAttr(project.pipelineStage) || '-';
        const progress = Number(project.progressPct) || 0;
        const row = `
          <tr class='proj-row ${expanded ? 'is-expanded' : ''}' data-open='${escAttr(project.id)}' aria-expanded='${expanded}'>
            <td><div class='project-row-name'>${escAttr(project.name) || 'Untitled project'}</div><div class='project-row-meta'>${project.leadId ? 'Lead: ' + escAttr(project.leadId) : 'Lead belum ditentukan'}</div></td>
            <td>${escAttr(project.requestorName) || '—'}<span class='project-row-meta'>${escAttr(project.requestorDept) || '—'}</span></td>
            <td>${badgeStatus(getDynamicStatus(project))}<span class='project-row-meta project-workflow-${escAttr(project.status || 'unknown')}'>Workflow: ${workflow}</span>${queueMetaLine ? `<span class='project-row-meta project-queue-context'>${escAttr(queueMetaLine)}</span>` : ''}${queueContext && queueContext.stagnation_level !== 'normal' ? `<span class='project-age-flag ${queueContext.stagnation_level}'>${queueContext.stagnation_level === 'critical' ? 'Stagnan >14 hari' : 'Perhatian ≥8 hari'}</span>` : ''}</td>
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
        ${workflowQueueError ? `<div class='project-queue-warning' role='status'><span>${escAttr(workflowQueueError)}</span><button type='button' class='mini-btn' id='project-queue-retry'>Coba muat ulang</button></div>` : ''}
        ${workflowQueueTruncated ? `<div class='project-queue-warning' role='status'>Daftar detail waiting dibatasi 2.000 record. Angka ringkasan tetap menghitung seluruh data.</div>` : ''}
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

  function renderProjectDetail(project) {
    const id = escAttr(project.id);
    const pics = uniquePicsInProject(project);
    const workflowHtml = renderProjectWorkflowHtml(project);
    const docs = Array.isArray(project.comparison_docs) ? project.comparison_docs : [];
    const sows = Array.isArray(project.sows) ? project.sows : [];
    const boqCount = sows.reduce((sum, sow) => sum + (Array.isArray(sow.boqs) ? sow.boqs.length : 0), 0);
    const itemCount = sows.reduce((sum, sow) => sum + (sow.boqs || []).reduce((count, boq) => count + (Array.isArray(boq.items) ? boq.items.length : 0), 0), 0);
    const sph = projectSph(project);

    const docsRows = docs.length ? docs.map(doc => `
      <div class='pw-document-row'>
        <div><strong>${escAttr(doc.vendor_name || 'Vendor tidak diketahui')}</strong><span>${fmtIdr(doc.offered_price)}</span></div>
        <a href='${escAttr(doc.file_path || '#')}' target='_blank' rel='noopener noreferrer'>Lihat file ↗</a>
      </div>`).join('') : `<div class='pw-empty'>Belum ada dokumen pembanding yang diunggah.</div>`;

    let scopeHtml = '';
    sows.forEach((sow, sowIndex) => {
      const boqs = Array.isArray(sow.boqs) ? sow.boqs : [];
      scopeHtml += `<section class='pw-sow'><div class='pw-sow-title'><span>SoW ${sowIndex + 1}</span><strong>${escAttr(sow.name || 'Scope tanpa nama')}</strong></div>`;
      boqs.forEach((boq, boqIndex) => {
        const items = Array.isArray(boq.items) ? boq.items : [];
        scopeHtml += `<div class='pw-boq'><div class='pw-boq-title'><strong>BoQ ${boqIndex + 1}: ${escAttr(boq.name || 'Tanpa nama')}</strong><span>${items.length} item</span></div>`;
        if (!items.length) {
          scopeHtml += `<div class='pw-empty'>Belum ada item pada BoQ ini.</div>`;
        } else {
          scopeHtml += `<div class='pw-boq-table-wrap'><table class='pw-boq-table'><thead><tr><th>Item</th><th>Qty</th><th>UoM</th><th>Vendor</th><th>SPH Awal</th><th>SPH Final</th><th>Efficiency</th><th>PIC</th></tr></thead><tbody>`;
          items.forEach(item => {
            let finalItemValue = null;
            let itemEfficiency = null;
            if (project.sphMode === 'item' && item.sphAwal != null) {
              finalItemValue = item.sphFinal != null ? item.sphFinal : item.sphAwal;
              itemEfficiency = efficiencyPct(item.sphAwal, finalItemValue);
            }
            const notes = item.notes ? `<div class='pw-item-note'>${escAttr(item.notes)}</div>` : '';
            const itemPics = (item.picIds || []).map(pic => `<span class='pic-chip'>${escAttr(pic)}</span>`).join('');
            scopeHtml += `<tr><td><strong>${escAttr(item.product) || '—'}</strong>${notes}</td><td>${escAttr(item.qty ?? '—')}</td><td>${escAttr(item.uom || '—')}</td><td>${escAttr(item.vendor || '—')}</td><td class='mono'>${project.sphMode === 'item' ? fmtIdr(item.sphAwal) : '—'}</td><td class='mono'>${project.sphMode === 'item' ? fmtIdr(finalItemValue) : '—'}</td><td class='mono'>${project.sphMode === 'item' ? fmtPct(itemEfficiency) : '—'}</td><td>${itemPics || '—'}</td></tr>`;
          });
          scopeHtml += '</tbody></table></div>';
        }
        scopeHtml += '</div>';
      });
      scopeHtml += '</section>';
    });

    const scopeContent = scopeHtml || `<div class='pw-empty'>Scope of Work belum tersedia.</div>`;
    return `
      <div class='detail-block project-workspace-detail'>
        <div class='pw-header'>
          <div><div class='pw-kicker'>PROJECT WORKSPACE</div><h3>${escAttr(project.name || 'Untitled project')}</h3><p>${escAttr(project.requestorName || 'Pemohon belum ditentukan')} · ${escAttr(project.requestorDept || 'Departemen belum ditentukan')}</p></div>
          <div class='pw-primary-actions'><button class='mini-btn' type='button' data-workflow-quick='${id}'>Quick Update</button><button class='mini-btn' type='button' data-edit-project='${id}'>Edit Project</button></div>
        </div>
        <div class='pw-facts'>
          <div><span>Lead Resource</span><strong>${escAttr(project.leadId || '—')}</strong></div>
          <div><span>PIC Terlibat</span><strong>${pics.length ? escAttr(pics.join(', ')) : '—'}</strong></div>
          <div><span>Pipeline</span><strong>${escAttr(project.pipelineStage || '—')}</strong></div>
          <div><span>SPH Awal</span><strong class='mono'>${fmtIdr(sph.awal)}</strong></div>
          <div><span>SPH Final</span><strong class='mono'>${fmtIdr(sph.final)}</strong></div>
        </div>
        <div class='pw-workflow'>${workflowHtml}</div>
        <section class='pw-section'>
          <div class='pw-section-heading'><div><h4>Commercial Documents</h4><p>${docs.length} dokumen pembanding tersimpan</p></div><button class='mini-btn' type='button' data-pw-upload='${id}'>+ Upload</button></div>
          <details class='pw-disclosure'><summary>Dokumen SPH Pembanding <span>${docs.length} file</span></summary><div class='pw-disclosure-content'>${docsRows}</div></details>
        </section>
        <section class='pw-section'>
          <div class='pw-section-heading'><div><h4>Scope &amp; BoQ</h4><p>${sows.length} SoW · ${boqCount} BoQ · ${itemCount} item</p></div></div>
          <details class='pw-disclosure'><summary>Lihat detail Scope of Work dan Bill of Quantity <span>${itemCount} item</span></summary><div class='pw-disclosure-content pw-scope-content'>${scopeContent}${project.sphMode === 'project' ? `<div class='note'>SPH dicatat di level total project, tidak dipecah per item.</div>` : ''}</div></details>
        </section>
        <details class='pw-more-actions'><summary>More project actions</summary><div class='pw-more-actions-content'>
          <button class='mini-btn' type='button' data-pw-template='${id}'>Template Revisi</button>
          <button class='mini-btn' type='button' data-pw-revise='${id}'>Revisi Excel BoQ</button>
          <button class='mini-btn' type='button' data-pw-report='${id}'>Download Excel</button>
          <button class='mini-btn danger' type='button' data-delete-project='${id}'>Hapus Project</button>
        </div></details>
      </div>`;
  }
  window.renderProjectDetail = renderProjectDetail;
  window.renderProjects = renderProjects;

  window.wireEvents = function () {
    baseWireEvents();
    document.querySelectorAll('[data-pw-upload]').forEach(button => {
      button.onclick = event => { event.stopPropagation(); openUploadPembandingModal(button.dataset.pwUpload); };
    });
    document.querySelectorAll('[data-pw-template]').forEach(button => {
      button.onclick = event => { event.stopPropagation(); downloadRevisionTemplate(button.dataset.pwTemplate); };
    });
    document.querySelectorAll('[data-pw-revise]').forEach(button => {
      button.onclick = event => { event.stopPropagation(); triggerRevisiBoq(button.dataset.pwRevise); };
    });
    document.querySelectorAll('[data-pw-report]').forEach(button => {
      button.onclick = event => { event.stopPropagation(); downloadProjectReport(button.dataset.pwReport); };
    });
    const queueRetry = document.getElementById('project-queue-retry');
    if (queueRetry) queueRetry.onclick = () => refreshWorkflowQueue(true);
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

  const baseLoadAll = loadAll;
  window.loadAll = async function (...args) {
    workflowQueueLoaded = false;
    const result = await baseLoadAll(...args);
    if (result && typeof activeTab !== 'undefined' && activeTab === 'projects') await refreshWorkflowQueue(true);
    return result;
  };

  const baseSaveAll = saveAll;
  window.saveAll = async function (options = {}) {
    const result = await baseSaveAll(options);
    if (result && typeof activeTab !== 'undefined' && activeTab === 'projects') {
      workflowQueueLoaded = false;
      await refreshWorkflowQueue(true);
    }
    return result;
  };

  console.info('Projects Work Queue enhancement loaded. Overview and Team & Load renderers are unchanged.');
})();