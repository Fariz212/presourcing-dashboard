(function () {
  'use strict';

  if (typeof render !== 'function' || typeof wireEvents !== 'function' || typeof projects === 'undefined') {
    console.error('Projects workspace enhancement could not initialize: dashboard globals are unavailable.');
    return;
  }

  const baseWireEvents = wireEvents;

  // Projects form progressive disclosure: keep the existing data model and save pipeline.
  const baseProjectModalHtml = projectModalHtml;
  const baseWireModalEvents = wireModalEvents;
  let pendingFormDisclosure = null;

  function formDisclosure(className, token, title, meta, content, open) {
    const details = document.createElement('details');
    details.className = 'pw-form-disclosure ' + className;
    if (open) details.open = true;

    const summary = document.createElement('summary');
    const code = document.createElement('span');
    code.className = 'pw-form-token';
    code.textContent = token;

    const heading = document.createElement('span');
    heading.className = 'pw-form-summary-title';
    heading.textContent = title;

    const context = document.createElement('span');
    context.className = 'pw-form-summary-meta';
    context.textContent = meta;

    summary.append(code, heading, context);
    details.append(summary, content);
    return details;
  }

  function applyProjectFormDisclosures(root) {
    const itemContainer = root.querySelector('#m-sph-item-container');
    if (!itemContainer) return;

    const pending = pendingFormDisclosure;
    const sowBlocks = Array.from(itemContainer.children).filter(node => node.classList && node.classList.contains('sow-block'));

    sowBlocks.forEach((sow, si) => {
      const sowName = sow.querySelector('.sow-name')?.value.trim() || 'SoW belum dinamai';
      const boqBlocks = Array.from(sow.children).filter(node => node.classList && node.classList.contains('boq-block'));
      const sowItemCount = boqBlocks.reduce((sum, boq) => sum + Array.from(boq.children).filter(node => node.classList && node.classList.contains('item-block')).length, 0);
      const sowOpen = si === 0 || (pending && pending.si === si);

      boqBlocks.forEach((boq, bi) => {
        const boqName = boq.querySelector('.boq-name')?.value.trim() || 'BoQ belum dinamai';
        const itemBlocks = Array.from(boq.children).filter(node => node.classList && node.classList.contains('item-block'));
        const activeSow = si === 0 || (pending && pending.si === si);
        const isPendingBoq = pending && pending.type === 'boq' && pending.si === si && pending.bi === bi;
        const isPendingItem = pending && pending.type === 'item' && pending.si === si && pending.bi === bi;
        const boqOpen = (activeSow && bi === 0) || Boolean(isPendingBoq) || Boolean(isPendingItem);

        itemBlocks.forEach((item, ii) => {
          const product = item.querySelector('.it-product')?.value.trim() || 'Item belum diisi';
          const qty = item.querySelector('.it-qty')?.value || '1';
          const vendor = item.querySelector('.it-vendor')?.value.trim();
          const meta = 'Qty ' + qty + (vendor ? ' · ' + vendor : '');
          const isFirstNewBranchItem = pending && (
            (pending.type === 'sow' && pending.si === si && bi === 0 && ii === 0) ||
            (pending.type === 'boq' && pending.si === si && pending.bi === bi && ii === 0)
          );
          const isInitialItem = !pending && si === 0 && bi === 0 && ii === 0;
          const itemOpen = Boolean(isInitialItem || isFirstNewBranchItem ||
            (pending && pending.type === 'item' && pending.si === si && pending.bi === bi && pending.ii === ii));
          const itemDetails = formDisclosure('pw-form-item', 'Item ' + (ii + 1), product, meta, item, itemOpen);
          boq.insertBefore(itemDetails, item);
        });

        const boqDetails = formDisclosure(
          'pw-form-boq',
          'B' + (bi + 1),
          boqName,
          itemBlocks.length + ' item',
          boq,
          Boolean(boqOpen)
        );
        sow.insertBefore(boqDetails, boq);
      });

      const sowDetails = formDisclosure(
        'pw-form-sow',
        'S' + (si + 1),
        sowName,
        boqBlocks.length + ' BoQ · ' + sowItemCount + ' item',
        sow,
        Boolean(sowOpen)
      );
      itemContainer.insertBefore(sowDetails, sow);
    });
  }

  window.projectModalHtml = function (project, isNew) {
    const template = document.createElement('template');
    template.innerHTML = baseProjectModalHtml(project, isNew).trim();
    const overlay = template.content.querySelector('#ov');
    const modalElement = template.content.querySelector('.project-modal');
    if (overlay) overlay.classList.add('pw-project-overlay');
    if (modalElement) {
      const heading = modalElement.querySelector('.modal-hd h3');
      if (heading) heading.id = 'pw-project-modal-title';
      modalElement.setAttribute('aria-labelledby', 'pw-project-modal-title');
      applyProjectFormDisclosures(modalElement);
    }
    pendingFormDisclosure = null;
    return template.innerHTML;
  };

  window.wireModalEvents = function () {
    const remember = (element, resolver) => {
      if (!element) return;
      element.addEventListener('click', () => {
        if (modal && modal.type === 'project') pendingFormDisclosure = resolver();
      }, true);
    };

    remember(document.getElementById('m-add-sow'), () => ({
      type: 'sow',
      si: modal.data.sows.length
    }));

    document.querySelectorAll('[data-add-boq]').forEach(button => {
      remember(button, () => {
        const si = Number(button.dataset.addBoq);
        return { type: 'boq', si, bi: modal.data.sows[si].boqs.length };
      });
    });

    document.querySelectorAll('[data-add-item]').forEach(button => {
      remember(button, () => {
        const [si, bi] = button.dataset.addItem.split(':').map(Number);
        return { type: 'item', si, bi, ii: modal.data.sows[si].boqs[bi].items.length };
      });
    });

    baseWireModalEvents();

    const updateSummary = (element, selector, fallback) => {
      const details = element.closest(selector);
      const title = details && details.querySelector('.pw-form-summary-title');
      if (title) title.textContent = element.value.trim() || fallback;
    };

    document.querySelectorAll('.sow-name').forEach(element => {
      element.addEventListener('input', () => updateSummary(element, '.pw-form-sow', 'SoW belum dinamai'));
    });
    document.querySelectorAll('.boq-name').forEach(element => {
      element.addEventListener('input', () => updateSummary(element, '.pw-form-boq', 'BoQ belum dinamai'));
    });
    document.querySelectorAll('.it-product, .it-qty, .it-vendor').forEach(element => {
      element.addEventListener('input', () => {
        const details = element.closest('.pw-form-item');
        if (!details) return;
        const product = details.querySelector('.it-product')?.value.trim() || 'Item belum diisi';
        const qty = details.querySelector('.it-qty')?.value || '1';
        const vendor = details.querySelector('.it-vendor')?.value.trim();
        const title = details.querySelector('.pw-form-summary-title');
        const meta = details.querySelector('.pw-form-summary-meta');
        if (title) title.textContent = product;
        if (meta) meta.textContent = 'Qty ' + qty + (vendor ? ' · ' + vendor : '');
      });
    });
  };
  let searchQuery = '';
  let queueFilter = 'all';

  let queueSort = 'newest';

  function jakartaDayIndex(value) {
    if (value == null || value === '') return null;
    const raw = value instanceof Date ? null : String(value).trim();
    const dateOnly = raw && raw.match(/^(\\d{4})-(\\d{2})-(\\d{2})$/);
    if (dateOnly) {
      return Math.floor(Date.UTC(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3])) / 86400000);
    }
    const date = value instanceof Date ? value : new Date(raw);
    if (Number.isNaN(date.getTime())) return null;
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit'
    }).formatToParts(date);
    const part = key => Number(parts.find(item => item.type === key)?.value);
    const year = part('year'), month = part('month'), day = part('day');
    if (!year || !month || !day) return null;
    return Math.floor(Date.UTC(year, month - 1, day) / 86400000);
  }

  function formatQueueDate(value) {
    if (!value) return 'Tanggal tidak tersedia';
    const date = /^\\d{4}-\\d{2}-\\d{2}$/.test(String(value))
      ? new Date(String(value) + 'T12:00:00+07:00')
      : new Date(value);
    if (Number.isNaN(date.getTime())) return 'Tanggal tidak tersedia';
    return new Intl.DateTimeFormat('id-ID', {
      timeZone: 'Asia/Jakarta', day: '2-digit', month: 'short', year: 'numeric'
    }).format(date);
  }

  function projectElapsedDays(project) {
    const start = jakartaDayIndex(project.createdAt);
    const end = project.closedAt ? jakartaDayIndex(project.closedAt) : jakartaDayIndex(new Date());
    if (start == null || end == null) return null;
    return Math.max(0, end - start);
  }

  function waitingElapsedDays(context) {
    if (!context || !context.waiting_since) return null;
    const start = new Date(context.waiting_since);
    if (Number.isNaN(start.getTime())) return null;
    return Math.max(0, Math.floor((Date.now() - start.getTime()) / 86400000));
  }

  function followUpLabel(context) {
    if (!context || !context.next_follow_up_at) return 'Follow-up belum dijadwalkan';
    const dueDay = jakartaDayIndex(context.next_follow_up_at);
    const today = jakartaDayIndex(new Date());
    if (dueDay == null || today == null) return 'Jadwal follow-up tidak valid';
    const delta = dueDay - today;
    if (delta < 0) return 'Terlambat ' + Math.abs(delta) + ' hari';
    if (delta === 0) return 'Jatuh tempo hari ini';
    return 'Jadwal ' + formatQueueDate(context.next_follow_up_at);
  }

  function projectCreatedDay(project) {
    return jakartaDayIndex(project.createdAt);
  }

  function sortProjectQueue(items) {
    return [...items].sort((a, b) => {
      const aCreated = projectCreatedDay(a);
      const bCreated = projectCreatedDay(b);
      const aAge = projectElapsedDays(a);
      const bAge = projectElapsedDays(b);
      let delta = 0;

      if (queueSort === 'oldest') {
        delta = (aCreated ?? -Infinity) - (bCreated ?? -Infinity);
      } else if (queueSort === 'age') {
        delta = (bAge ?? -Infinity) - (aAge ?? -Infinity);
      } else if (queueSort === 'rfs') {
        const aRfs = jakartaDayIndex(a.targetRfs);
        const bRfs = jakartaDayIndex(b.targetRfs);
        delta = (aRfs ?? Infinity) - (bRfs ?? Infinity);
      } else {
        delta = (bCreated ?? -Infinity) - (aCreated ?? -Infinity);
      }

      if (delta !== 0 && !Number.isNaN(delta)) return delta;
      return String(a.name || '').localeCompare(String(b.name || ''), 'id') ||
        String(a.id || '').localeCompare(String(b.id || ''));
    });
  }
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
    const matching = projects.filter(project => {
      if (filters.priority !== 'all' && project.priority !== filters.priority) return false;
      if (!queueMatches(project)) return false;
      if (query) {
        const searchable = [project.name, project.requestorName, project.requestorDept, project.leadId]
          .map(value => String(value || '').toLowerCase()).join(' ');
        if (!searchable.includes(query)) return false;
      }
      return true;
    });
    const filtered = sortProjectQueue(matching);

    const total = projects.length;
    const active = projects.filter(project => project.status === 'ongoing' || project.status === 'no_update').length;
    const waiting = projects.filter(project => project.status === 'no_update').length;
    const closed = projects.filter(project => project.status === 'win' || project.status === 'lose').length;
    const due = Number(workflowQueueSummary.follow_up_due_count) || 0;
    const critical = Number(workflowQueueSummary.critical_count) || 0;
    const warningBand = Math.max(0, (Number(workflowQueueSummary.warning_count) || 0) - critical);
    const metricValue = value => workflowQueueLoaded ? value : '…';

    const tabs = [
      ['all', 'Semua Project', total, false],
      ['action_required', 'Perlu Tindakan', waiting, false],
      ['follow_up_due', 'Follow-up Jatuh Tempo', metricValue(due), !workflowQueueLoaded],
      ['active', 'Aktif', active, false],
      ['closed', 'Selesai', closed, false]
    ].map(([key, label, amount, disabled]) =>
      `<button type='button' class='project-queue-tab ${queueFilter === key ? 'active' : ''}' data-project-queue='${key}' aria-pressed='${queueFilter === key}' ${disabled ? 'disabled' : ''}>${label}<strong>${amount}</strong></button>`
    ).join('');

    let rows = '';
    if (!filtered.length) {
      rows = `<tr><td colspan='9'><div class='empty'>Tidak ada project yang cocok dengan pencarian atau filter ini.</div></td></tr>`;
    } else {
      rows = filtered.map(project => {
        const sph = projectSph(project);
        const efficiency = efficiencyPct(sph.awal, sph.final);
        const expanded = String(openProjectId) === String(project.id);
        const workflow = workflowStatus(project);
        const queueContext = workflowQueue.get(String(project.id));
        const ewsStatus = getDynamicStatus(project);
        const ewsLabel = ewsStatus === 'Planned' ? 'Target RFS belum diisi' : ewsStatus;
        const projectAge = projectElapsedDays(project);
        const isClosed = project.status === 'win' || project.status === 'lose';
        const createdLabel = formatQueueDate(project.createdAt);
        const waitingDays = waitingElapsedDays(queueContext);
        const queueMetaLine = queueContext
          ? 'Menunggu ' + waitingForLabel(queueContext) + ' · ' +
            (waitingDays == null ? 'usia tunggu tidak tersedia' : waitingDays + ' hari') +
            ' · ' + followUpLabel(queueContext)
          : project.status === 'no_update'
            ? (workflowQueueLoaded ? 'Konteks menunggu belum ditemukan' : 'Memuat konteks No Update…')
            : '';

        const priority = String(project.priority || 'Medium');
        const priorityClass = priority.toLowerCase().replace(/[^a-z0-9-]/g, '');
        const priorityPill = `<span class='project-priority-pill ${priorityClass}'>${escAttr(priority)}</span>`;
        const ageCell = `
          <div class='project-age-cell'>
            <strong>${projectAge == null ? '—' : projectAge + ' hari'}</strong>
            <span class='project-age-label'>${isClosed ? 'Durasi sampai selesai' : 'Usia proyek'}</span>
            <span class='project-row-meta'>Dibuat ${escAttr(createdLabel)}</span>
            ${isClosed && project.closedAt ? `<span class='project-row-meta'>Selesai ${escAttr(formatQueueDate(project.closedAt))}</span>` : ''}
          </div>`;

        const waitingFlag = queueContext && queueContext.stagnation_level !== 'normal'
          ? `<span class='project-age-flag ${escAttr(queueContext.stagnation_level)}'>${queueContext.stagnation_level === 'critical' ? 'Menunggu >14 hari' : 'Menunggu ≥8 hari'}</span>`
          : '';

        const pipeline = escAttr(project.pipelineStage) || 'Belum ditentukan';
        const progress = Math.max(0, Math.min(100, Number(project.progressPct) || 0));
        const row = `
          <tr class='proj-row ${expanded ? 'is-expanded' : ''}' data-open='${escAttr(project.id)}' aria-expanded='${expanded}'>
            <td>
              <div class='project-row-title'>${priorityPill}<strong class='project-row-name'>${escAttr(project.name) || 'Untitled project'}</strong></div>
              <div class='project-row-meta'>Lead: ${escAttr(project.leadId) || 'Belum ditentukan'}</div>
            </td>
            <td>${escAttr(project.requestorName) || '—'}<span class='project-row-meta'>${escAttr(project.requestorDept) || '—'}</span></td>
            <td>
              ${badgeStatus(ewsLabel)}
              <span class='project-row-meta project-workflow-${escAttr(project.status || 'unknown')}'>Workflow: ${escAttr(workflow)}</span>
              ${queueMetaLine ? `<span class='project-row-meta project-queue-context'>${escAttr(queueMetaLine)}</span>` : ''}
              ${waitingFlag}
            </td>
            <td><span class='project-pipeline-label'>${pipeline}</span><span class='project-row-meta'>${progress}%</span></td>
            <td class='num mono'>${fmtIdr(sph.awal)}</td>
            <td class='num mono'>${fmtIdr(sph.final)}</td>
            <td class='num mono'>${fmtPct(efficiency)}</td>
            <td>${ageCell}</td>
            <td class='project-row-actions'>
              <button type='button' class='mini-btn' data-workflow-quick='${escAttr(project.id)}'>Quick Update</button>
              <span class='project-open-indicator'>${expanded ? 'Tutup detail ↑' : 'Buka detail ↓'}</span>
            </td>
          </tr>`;
        return row + (expanded ? `<tr class='project-detail-row'><td colspan='9'>${renderProjectDetail(project)}</td></tr>` : '');
      }).join('');
    }

    const sortLabel = {
      newest: 'Terbaru dibuat',
      oldest: 'Terlama dibuat',
      age: 'Usia proyek terpanjang',
      rfs: 'Target RFS terdekat'
    }[queueSort] || 'Terbaru dibuat';

    return `
      <section class='projects-workspace' aria-label='Project work queue'>
        <div class='projects-workspace-head'>
          <div>
            <div class='projects-eyebrow'>MATERIAL &amp; SERVICES</div>
            <h2>Project Work Queue</h2>
            <p>Antrean diurutkan berdasarkan tanggal dibuat terbaru. Gunakan kategori untuk memisahkan pekerjaan dan tindakan.</p>
          </div>
          <button class='btn-primary' id='btn-new-project'>+ Project baru</button>
        </div>
        ${workflowQueueError ? `<div class='project-queue-warning' role='status'><span>${escAttr(workflowQueueError)}</span><button type='button' class='mini-btn' id='project-queue-retry'>Coba muat ulang</button></div>` : ''}
        ${workflowQueueTruncated ? `<div class='project-queue-warning' role='status'>Daftar detail waiting dibatasi 2.000 record. Angka ringkasan tetap menghitung seluruh data.</div>` : ''}

        <div class='project-queue-summary' aria-label='Sinyal tindakan'>
          <div class='project-summary-item'>
            <span>Follow-up jatuh tempo</span>
            <strong class='queue-metric-due'>${metricValue(due)}</strong>
            <small>Perlu ditindaklanjuti sekarang</small>
          </div>
          <div class='project-summary-item'>
            <span>Menunggu 8–14 hari</span>
            <strong class='queue-metric-warning'>${metricValue(warningBand)}</strong>
            <small>Risiko stagnasi meningkat</small>
          </div>
          <div class='project-summary-item'>
            <span>Menunggu lebih dari 14 hari</span>
            <strong class='queue-metric-critical'>${metricValue(critical)}</strong>
            <small>Perlu eskalasi</small>
          </div>
        </div>

        <div class='panel project-register-panel'>
          <div class='project-register-toolbar'>
            <div class='project-queue-tabs' role='group' aria-label='Kategori antrean project'>${tabs}</div>
            <div class='project-register-controls'>
              <label class='project-search'>
                <span aria-hidden='true'>⌕</span>
                <input id='project-search' type='search' value='${escAttr(searchQuery)}' placeholder='Cari nama project, pemohon, departemen, atau lead…' autocomplete='off' aria-label='Cari project'>
              </label>
              <label class='project-control-field'>
                <span>Prioritas</span>
                <select id='f-priority' aria-label='Filter prioritas'>
                  <option value='all'>Semua prioritas</option>
                  <option value='Urgent'>Urgent</option>
                  <option value='High'>High</option>
                  <option value='Medium'>Medium</option>
                </select>
              </label>
              <label class='project-control-field project-sort-field'>
                <span>Urutkan</span>
                <select id='project-sort' aria-label='Urutkan project'>
                  <option value='newest' ${queueSort === 'newest' ? 'selected' : ''}>Terbaru dibuat</option>
                  <option value='oldest' ${queueSort === 'oldest' ? 'selected' : ''}>Terlama dibuat</option>
                  <option value='age' ${queueSort === 'age' ? 'selected' : ''}>Usia proyek terpanjang</option>
                  <option value='rfs' ${queueSort === 'rfs' ? 'selected' : ''}>Target RFS terdekat</option>
                </select>
              </label>
            </div>
          </div>
          <div class='project-register-result'>
            <span><strong>${filtered.length}</strong> dari <strong>${total}</strong> project</span>
            <span>Urutan: <strong>${escAttr(sortLabel)}</strong></span>
          </div>
          <div class='panel-body project-register-table-wrap'>
            <table class='project-register-table'>
              <thead><tr>
                <th>Project</th>
                <th>Pemohon</th>
                <th>EWS / Workflow</th>
                <th>Tahap Pipeline</th>
                <th class='num'>SPH Awal</th>
                <th class='num'>SPH Final</th>
                <th class='num'>Efficiency</th>
                <th>Usia / Lead Time</th>
                <th>Aksi</th>
              </tr></thead>
              <tbody>${rows}</tbody>
            </table>
          </div>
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
          <div class='pw-primary-actions'><button class='mini-btn' type='button' data-edit-project='${id}'>Edit Project</button></div>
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
    const sort = document.getElementById('project-sort');
    if (sort) sort.onchange = () => { queueSort = sort.value || 'newest'; render(); };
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