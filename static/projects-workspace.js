(function () {
  'use strict';

  if (typeof render !== 'function' || typeof wireEvents !== 'function' || typeof projects === 'undefined') {
    console.error('Projects workspace enhancement could not initialize: dashboard globals are unavailable.');
    return;
  }

  const baseWireEvents = wireEvents;

  // Bind Edit Project through delegation because the detail panel is rendered dynamically.
  document.addEventListener('click', event => {
    const button = event.target && event.target.closest
      ? event.target.closest('[data-project-edit-open]')
      : null;
    if (!button) return;

    event.preventDefault();
    event.stopPropagation();

    const projectId = String(button.getAttribute('data-project-edit-open') || '');
    const project = projects.find(item => String(item.id) === projectId);
    if (!project) {
      console.error('Edit Project: project ID not found.', projectId);
      alert('Project tidak ditemukan. Muat ulang halaman lalu coba lagi.');
      return;
    }

    try {
      openProjectModal(project.id);
    } catch (error) {
      console.error('Edit Project: gagal membuka form.', error);
      alert('Form Edit Project gagal dibuka. Periksa Console browser untuk detail error.');
    }
  }, true);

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
      sow.querySelector('.sow-index')?.remove();
      const boqBlocks = Array.from(sow.children).filter(node => node.classList && node.classList.contains('boq-block'));
      const sowItemCount = boqBlocks.reduce((sum, boq) => sum + Array.from(boq.children).filter(node => node.classList && node.classList.contains('item-block')).length, 0);
      const sowOpen = si === 0 || (pending && pending.si === si);

      boqBlocks.forEach((boq, bi) => {
        const boqName = boq.querySelector('.boq-name')?.value.trim() || 'BoQ belum dinamai';
        boq.querySelector('.boq-number')?.remove();
        const itemBlocks = Array.from(boq.children).filter(node => node.classList && node.classList.contains('item-block'));
        const activeSow = si === 0 || (pending && pending.si === si);
        const isPendingBoq = pending && pending.type === 'boq' && pending.si === si && pending.bi === bi;
        const isPendingItem = pending && pending.type === 'item' && pending.si === si && pending.bi === bi;
        const boqOpen = (activeSow && bi === 0) || Boolean(isPendingBoq) || Boolean(isPendingItem);

        itemBlocks.forEach((item, ii) => {
          const product = item.querySelector('.it-product')?.value.trim() || 'Item belum diisi';
          item.querySelector('.item-label')?.remove();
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
    const dateOnly = raw && raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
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
    const date = /^\d{4}-\d{2}-\d{2}$/.test(String(value))
      ? new Date(String(value) + 'T12:00:00+07:00')
      : new Date(value);
    if (Number.isNaN(date.getTime())) return 'Tanggal tidak tersedia';
    return new Intl.DateTimeFormat('id-ID', {
      timeZone: 'Asia/Jakarta', day: '2-digit', month: 'short', year: 'numeric'
    }).format(date);
  }

  function formatQueueDateTime(value) {
    if (!value) return '—';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '—';
    return new Intl.DateTimeFormat('id-ID', {
      timeZone: 'Asia/Jakarta', day: '2-digit', month: 'short', year: 'numeric',
      hour: '2-digit', minute: '2-digit'
    }).format(date);
  }

  function projectElapsedDays(project) {
    const start = jakartaDayIndex(project.createdAt);
    const end = project.closedAt ? jakartaDayIndex(project.closedAt) : jakartaDayIndex(new Date());
    if (start == null || end == null) return null;
    return Math.max(0, end - start);
  }

  function waitingElapsedDays(context) {
    if (!context || context.waiting_elapsed_days == null) return null;
    const value = Number(context.waiting_elapsed_days);
    return Number.isFinite(value) ? Math.max(0, value) : null;
  }

  function followUpDelta(context) {
    if (!context || context.follow_up_days_delta == null) return null;
    const value = Number(context.follow_up_days_delta);
    return Number.isFinite(value) ? value : null;
  }

  function followUpLabel(context) {
    if (!context || !context.next_follow_up_at) return 'Follow-up belum dijadwalkan';
    const delta = followUpDelta(context);
    if (delta == null) return 'Jadwal follow-up tidak tersedia';
    if (delta < 0) return 'Terlambat ' + Math.abs(delta) + ' hari';
    if (delta === 0) return 'Jatuh tempo hari ini';
    return 'Dalam ' + delta + ' hari · ' + formatQueueDate(context.next_follow_up_at);
  }

  function workflowStatus(project) {
    const labels = { ongoing: 'Berjalan', no_update: 'No Update', win: 'Menang', lose: 'Kalah' };
    return labels[project.status] || 'Belum ditetapkan';
  }

  function projectEwsState(project) {
    if (project.status === 'win' || project.status === 'lose') {
      return { label: 'Selesai', tone: 'complete' };
    }
    if (!project.targetRfs) return { label: 'Target RFS belum diisi', tone: 'missing' };
    const target = jakartaDayIndex(project.targetRfs);
    const today = jakartaDayIndex(new Date());
    if (target == null || today == null) return { label: 'Target RFS tidak valid', tone: 'missing' };
    const days = target - today;
    if (days < 0) return { label: 'Overdue ' + Math.abs(days) + ' hari', tone: 'critical' };
    if (days <= 14) return { label: 'At Risk · ' + days + ' hari', tone: 'warning' };
    return { label: 'On Track', tone: 'healthy' };
  }

  function priorityLabel(value) {
    const labels = { Urgent: 'Urgent', High: 'High', Medium: 'Medium' };
    return labels[value] || 'Medium';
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
        if (!response.ok || result.success !== true) {
          throw new Error(result.message || ('Workflow queue unavailable (HTTP ' + response.status + ').'));
        }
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
    const labels = {
      presales: 'Presales', sales: 'Sales', customer: 'Customer',
      internal_presourcing: 'Internal Presourcing',
      other: item && item.waiting_for_other ? item.waiting_for_other : 'Other'
    };
    return item ? (labels[item.waiting_for] || 'Pihak belum diketahui') : '';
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

  function sortProjectQueue(items) {
    return [...items].sort((a, b) => {
      const aCreated = jakartaDayIndex(a.createdAt);
      const bCreated = jakartaDayIndex(b.createdAt);
      const aAge = projectElapsedDays(a);
      const bAge = projectElapsedDays(b);
      const aContext = workflowQueue.get(String(a.id));
      const bContext = workflowQueue.get(String(b.id));
      let delta = 0;

      if (queueSort === 'oldest') {
        delta = (aCreated ?? Infinity) - (bCreated ?? Infinity);
      } else if (queueSort === 'age') {
        delta = (bAge ?? -Infinity) - (aAge ?? -Infinity);
      } else if (queueSort === 'rfs') {
        delta = (jakartaDayIndex(a.targetRfs) ?? Infinity) - (jakartaDayIndex(b.targetRfs) ?? Infinity);
      } else if (queueSort === 'waiting') {
        delta = (waitingElapsedDays(bContext) ?? -Infinity) - (waitingElapsedDays(aContext) ?? -Infinity);
      } else if (queueSort === 'followup') {
        delta = (followUpDelta(aContext) ?? Infinity) - (followUpDelta(bContext) ?? Infinity);
        if (!delta) delta = (waitingElapsedDays(bContext) ?? -Infinity) - (waitingElapsedDays(aContext) ?? -Infinity);
      } else {
        delta = (bCreated ?? -Infinity) - (aCreated ?? -Infinity);
      }

      if (delta !== 0 && !Number.isNaN(delta)) return delta;
      return String(a.name || '').localeCompare(String(b.name || ''), 'id') ||
        String(a.id || '').localeCompare(String(b.id || ''));
    });
  }

  function renderProjects() {
    if (!workflowQueueLoaded && !workflowQueuePromise) refreshWorkflowQueue();

    const query = String(searchQuery || '').trim().toLowerCase();
    const matching = projects.filter(project => {
      if (filters.priority !== 'all' && project.priority !== filters.priority) return false;
      if (!queueMatches(project)) return false;
      if (query) {
        const searchable = [
          project.id, project.name, project.requestorName, project.requestorDept,
          project.leadId, project.pipelineStage, project.targetRfs
        ].map(value => String(value || '').toLowerCase()).join(' ');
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
      "<button type='button' class='project-queue-tab " + (queueFilter === key ? 'active' : '') +
      "' data-project-queue='" + key + "' aria-pressed='" + (queueFilter === key) + "'" +
      (disabled ? ' disabled' : '') + ">" + label + "<strong>" + amount + "</strong></button>"
    ).join('');

    const hasActiveFilters = queueFilter !== 'all' || filters.priority !== 'all' || Boolean(query) || queueSort !== 'newest';
    const sortLabels = {
      newest: 'Terbaru dibuat', oldest: 'Terlama dibuat', age: 'Usia / lead time terpanjang',
      rfs: 'Target RFS terdekat', waiting: 'Menunggu paling lama', followup: 'Follow-up paling mendesak'
    };
    let rows = '';

    if (!filtered.length) {
      rows = "<tr><td colspan='7'><div class='pw-queue-empty'><strong>" +
        (projects.length ? 'Tidak ada project yang cocok' : 'Belum ada project') +
        "</strong><span>" + (projects.length ? 'Ubah kategori atau kriteria pencarian untuk melihat hasil lain.' : 'Buat project pertama untuk memulai antrean.') +
        "</span>" +
        "</div></td></tr>";
    } else {
      rows = filtered.map(project => {
        const id = escAttr(project.id);
        const expanded = String(openProjectId) === String(project.id);
        const queueContext = workflowQueue.get(String(project.id));
        const sph = projectSph(project);
        const efficiency = efficiencyPct(sph.awal, sph.final);
        const age = projectElapsedDays(project);
        const isClosed = project.status === 'win' || project.status === 'lose';
        const createdLabel = project.createdAt ? formatQueueDate(project.createdAt) : 'Tanggal dibuat tidak tersedia';
        const ews = projectEwsState(project);
        const workflow = workflowStatus(project);
        const waitingDays = waitingElapsedDays(queueContext);
        const isWaiting = project.status === 'no_update';
        const nextAction = isWaiting
          ? (queueContext
            ? "<div class='project-next-action'><strong>Menunggu " + escAttr(waitingForLabel(queueContext)) + "</strong>" +
              "<span>" + (waitingDays == null ? 'Usia tunggu tidak tersedia' : 'Sudah menunggu ' + waitingDays + ' hari') + "</span>" +
              "<span class='" + (queueContext.follow_up_due ? 'is-overdue' : 'is-scheduled') + "'>" + escAttr(followUpLabel(queueContext)) + "</span></div>"
            : "<div class='project-next-action is-missing'>Konteks menunggu belum tercatat</div>")
          : "<div class='project-next-action'><strong>" + (isClosed ? 'Project ditutup' : 'Target RFS') +
            "</strong><span>" + escAttr(project.targetRfs ? formatQueueDate(project.targetRfs) : 'Tanggal target belum diisi') + "</span></div>";

        const priority = priorityLabel(project.priority);
        const priorityClass = priority.toLowerCase();
        const owner = String(project.leadId || '').trim();
        const requester = String(project.requestorName || '').trim();
        const requesterDept = String(project.requestorDept || '').trim();
        const pipelineProgress = Math.max(0, Math.min(100, Number(project.progressPct) || 0));
        const ageLabel = age == null ? 'Tidak tersedia' : age + ' hari';
        const ageCaption = isClosed ? 'Lead time hingga selesai' : 'Usia project';
        const commercial = "<div class='project-commercial'>" +
          "<div><small>SPH Awal</small><strong>" + fmtIdr(sph.awal) + "</strong></div>" +
          "<div><small>SPH Final</small><strong>" + fmtIdr(sph.final) + "</strong></div>" +
          "<span class='project-efficiency'>Efficiency " + fmtPct(efficiency) + "</span></div>";

        const ageHtml = "<div class='project-age-cell'><strong>" + ageLabel + "</strong>" +
          "<span>" + ageCaption + "</span><small>Dibuat " + escAttr(createdLabel) + "</small>" +
          (isClosed && project.closedAt ? "<small>Selesai " + escAttr(formatQueueDate(project.closedAt)) + "</small>" : '') +
          "</div>";

        const ageFlag = queueContext && queueContext.stagnation_level !== 'normal'
          ? "<span class='project-age-flag " + escAttr(queueContext.stagnation_level) + "'>" +
            (queueContext.stagnation_level === 'critical' ? 'Stagnan ≥14 hari' : 'Stagnan 8–13 hari') + "</span>"
          : '';

        const row = "<tr class='proj-row " + (expanded ? 'is-expanded' : '') + "'>" +
          "<td data-label='Project / Prioritas'><div class='project-row-title'><span class='project-priority-pill " + priorityClass + "'>" + escAttr(priority) + "</span>" +
          "<strong class='project-row-name'>" + (escAttr(project.name) || 'Untitled project') + "</strong></div>" +
          "</td>" +
          "<td data-label='Lead / Pemohon'><strong class='project-owner'>" + (escAttr(owner) || 'Lead belum ditentukan') + "</strong>" +
          "<span class='project-row-meta'>Pemohon: " + (escAttr(requester) || '—') + "</span>" +
          "<span class='project-row-meta'>" + (escAttr(requesterDept) || 'Departemen belum ditentukan') + "</span></td>" +
          "<td data-label='EWS / Workflow / Next Action'><div class='project-status-stack'><span class='project-ews-badge " + ews.tone + "'>" + escAttr(ews.label) +
          "</span><span class='project-workflow-pill status-" + escAttr(project.status || 'unknown') + "'>" + escAttr(workflow) + "</span></div>" +
          nextAction + ageFlag + "</td>" +
          "<td data-label='Pipeline'><strong class='project-pipeline-label'>" + (escAttr(project.pipelineStage) || 'Belum ditentukan') + "</strong>" +
          "<div class='project-progress-track'><span style='width:" + pipelineProgress + "%'></span></div>" +
          "<small class='project-progress-label'>" + pipelineProgress + "%</small></td>" +
          "<td data-label='SPH / Efficiency'>" + commercial + "</td>" +
          "<td data-label='Usia / Lead Time'>" + ageHtml + "</td>" +
          "<td data-label='Aksi' class='project-row-actions'><button type='button' class='mini-btn' data-workflow-quick='" + id + "'>Quick Update</button>" +
          "<button type='button' class='project-detail-toggle' data-project-detail-toggle='" + id + "' aria-expanded='" + expanded + "'>" +
          (expanded ? 'Tutup detail ↑' : 'Lihat detail ↓') + "</button></td></tr>";

        return row + (expanded
          ? "<tr class='project-detail-row'><td colspan='7'>" + renderProjectDetail(project) + "</td></tr>"
          : '');
      }).join('');
    }

    return "<section class='projects-workspace' aria-label='Project work queue'>" +
      "<div class='projects-workspace-head'><div><div class='projects-eyebrow'>MATERIAL &amp; SERVICES</div>" +
      "<h2>Project Work Queue</h2><p>Prioritaskan tindak lanjut, pantau usia project, dan lanjutkan pekerjaan dari satu antrean.</p></div>" +
      "<button class='btn-primary' id='btn-new-project'>+ Project baru</button></div>" +
      (workflowQueueError ? "<div class='project-queue-warning' role='status'><span>" + escAttr(workflowQueueError) +
        "</span><button type='button' class='mini-btn' id='project-queue-retry'>Coba muat ulang</button></div>" : '') +
      (workflowQueueTruncated ? "<div class='project-queue-warning' role='status'>Daftar detail waiting dibatasi 2.000 record. Angka ringkasan tetap menghitung seluruh data.</div>" : '') +
      "<div class='project-queue-summary' aria-label='Sinyal tindakan'>" +
        "<div class='project-summary-item due'><span>Follow-up jatuh tempo</span><strong>" + metricValue(due) +
          "</strong><small>Jadwal hari ini atau sudah lewat</small></div>" +
        "<div class='project-summary-item warning'><span>Menunggu 8–13 hari</span><strong>" + metricValue(warningBand) +
          "</strong><small>Perlu ditindaklanjuti</small></div>" +
        "<div class='project-summary-item critical'><span>Menunggu ≥14 hari</span><strong>" + metricValue(critical) +
          "</strong><small>Prioritas eskalasi</small></div>" +
      "</div>" +
      "<div class='panel project-register-panel'><div class='project-register-toolbar'>" +
        "<div class='project-queue-tabs' role='group' aria-label='Kategori antrean project'>" + tabs + "</div>" +
        "<div class='project-register-controls'>" +
          "<label class='project-search'><span aria-hidden='true'>⌕</span><input id='project-search' type='search' value='" +
          escAttr(searchQuery) + "' placeholder='Cari nama project, pemohon, departemen, lead, atau ID…' autocomplete='off' aria-label='Cari project'></label>" +
          "<label class='project-control-field'><span>Prioritas</span><select id='f-priority' aria-label='Filter prioritas'>" +
            "<option value='all'>Semua prioritas</option><option value='Urgent'>Urgent</option><option value='High'>High</option><option value='Medium'>Medium</option></select></label>" +
          "<label class='project-control-field project-sort-field'><span>Urutkan</span><select id='project-sort' aria-label='Urutkan project'>" +
            "<option value='newest' " + (queueSort === 'newest' ? 'selected' : '') + ">Terbaru dibuat</option>" +
            "<option value='oldest' " + (queueSort === 'oldest' ? 'selected' : '') + ">Terlama dibuat</option>" +
            "<option value='age' " + (queueSort === 'age' ? 'selected' : '') + ">Usia / lead time terpanjang</option>" +
            "<option value='rfs' " + (queueSort === 'rfs' ? 'selected' : '') + ">Target RFS terdekat</option>" +
            "<option value='waiting' " + (queueSort === 'waiting' ? 'selected' : '') + ">Menunggu paling lama</option>" +
            "<option value='followup' " + (queueSort === 'followup' ? 'selected' : '') + ">Follow-up paling mendesak</option>" +
          "</select></label>" +
          (hasActiveFilters ? "<button type='button' class='project-clear-filters' id='project-clear-filters'>Reset</button>" : '') +
        "</div></div>" +
        "<div class='project-register-result'><span><strong>" + filtered.length + "</strong> dari <strong>" + total +
        "</strong> project ditampilkan</span><span>Urutan: <strong>" + escAttr(sortLabels[queueSort] || sortLabels.newest) +
        "</strong></span></div>" +
        "<div class='panel-body project-register-table-wrap'><table class='project-register-table'>" +
        "<colgroup><col class='col-project'><col class='col-owner'><col class='col-status'><col class='col-pipeline'><col class='col-commercial'><col class='col-age'><col class='col-actions'></colgroup>" +
        "<thead><tr><th>Project &amp; Prioritas</th><th>Lead / Pemohon</th><th>EWS / Workflow &amp; Next Action</th>" +
        "<th>Pipeline</th><th>SPH / Efficiency</th><th>Usia / Lead Time</th><th>Aksi</th></tr></thead><tbody>" + rows +
        "</tbody></table></div></div></section>";
  }

  function renderProjectWorkflowHtml(project) {
    const id = String(project.id);
    if (!workflowCache.has(id) && !workflowRequests.has(id)) loadProjectWorkflow(id);
    const data = workflowCache.get(id);
    const isNoUpdate = project.status === 'no_update';
    const listContext = workflowQueue.get(id);
    let contextHtml = "<div class='pw-workflow-empty'>Tidak ada konteks No Update aktif.</div>";

    if (isNoUpdate && data && data.waiting_context) {
      const context = data.waiting_context;
      const stageLabels = { before_rfi: 'Before RFI', after_rfi: 'After RFI', non_rfi_other: 'Non-RFI / Other' };
      const waitingLabels = {
        presales: 'Presales', sales: 'Sales', customer: 'Customer',
        internal_presourcing: 'Internal Presourcing', other: 'Other'
      };
      const waitingFor = workflowLabel(context.waiting_for, waitingLabels) +
        (context.waiting_for === 'other' && context.waiting_for_other ? ' — ' + escAttr(context.waiting_for_other) : '');
      const age = waitingElapsedDays(listContext);
      const level = listContext ? listContext.stagnation_level : (age == null ? 'normal' : age >= 14 ? 'critical' : age >= 8 ? 'warning' : 'normal');
      const followLabel = followUpLabel(listContext);
      const followDeltaValue = followUpDelta(listContext);
      const followTone = followDeltaValue != null && followDeltaValue <= 0 ? 'attention' : 'normal';
      const ageText = age == null ? 'Usia tunggu tidak tersedia' : age + ' hari';
      const warningText = level === 'critical'
        ? 'Ambang eskalasi tercapai: penantian sudah ≥14 hari.'
        : level === 'warning'
          ? 'Perlu perhatian: penantian sudah 8–13 hari.'
          : 'Penantian masih di bawah ambang perhatian.';
      contextHtml = "<div class='pw-waiting-grid'>" +
        "<div><small>Waiting Stage</small><strong>" + escAttr(workflowLabel(context.waiting_stage, stageLabels)) + "</strong></div>" +
        "<div><small>Menunggu pihak</small><strong>" + waitingFor + "</strong></div>" +
        "<div><small>Waiting Since</small><strong>" + escAttr(formatQueueDateTime(context.waiting_since)) + "</strong></div>" +
        "<div><small>Usia menunggu</small><strong>" + escAttr(ageText) + "</strong></div>" +
        "<div><small>Last Follow-up</small><strong>" + escAttr(formatQueueDateTime(context.last_follow_up_at)) + "</strong></div>" +
        "<div><small>Next Follow-up</small><strong>" + escAttr(context.next_follow_up_at ? formatQueueDate(context.next_follow_up_at) : 'Belum dijadwalkan') + "</strong></div>" +
      "</div><div class='pw-waiting-alert " + level + "'><strong>" + escAttr(warningText) +
        "</strong><span class='" + followTone + "'>" + escAttr(followLabel) + "</span></div>";
    } else if (isNoUpdate && data && data.load_error) {
      contextHtml = "<div class='pw-workflow-empty is-error'>" + escAttr(data.load_error) + "</div>";
    } else if (isNoUpdate && data && !data.waiting_context) {
      contextHtml = "<div class='pw-workflow-empty is-error'>Konteks penantian belum tercatat. Gunakan Quick Update untuk melengkapinya.</div>";
    } else if (isNoUpdate && !data) {
      contextHtml = "<div class='pw-workflow-empty'>Memuat konteks menunggu dan aktivitas…</div>";
    }

    const activities = data && Array.isArray(data.activities) ? data.activities.slice(-6).reverse() : [];
    const labels = {
      status_change: 'Perubahan status',
      quick_update: 'Quick Update',
      follow_up: 'Follow-up',
      response_received: 'Response Received'
    };
    const activityHtml = activities.length
      ? activities.map(item =>
          "<li><span class='pw-activity-dot'></span><div><div class='pw-activity-head'><strong>" +
          escAttr(workflowLabel(item.activity_type, labels)) + "</strong><time>" +
          escAttr(formatQueueDateTime(item.created_at)) + "</time></div><p>" +
          escAttr(item.note || 'Tidak ada catatan') + "</p><small>" +
          escAttr(item.actor_username || '—') + "</small></div></li>"
        ).join('')
      : (data && !data.load_error ? "<li class='pw-no-activity'>Belum ada aktivitas yang tercatat.</li>" : '');

    const actions = isNoUpdate
      ? "<div class='pw-workflow-actions'><button type='button' class='mini-btn' data-workflow-followup='" + escAttr(id) +
        "'>Catat Follow-up</button><button type='button' class='mini-btn primary' data-workflow-response='" + escAttr(id) +
        "'>Response Received</button></div>"
      : '';

    return "<section class='pw-workflow-card' aria-label='Project workflow and follow-up'>" +
      "<div class='pw-workflow-heading'><div><span class='pw-section-kicker'>OPERASIONAL</span>" +
      "<h4>Status &amp; Follow-up</h4><p>" + (isNoUpdate ? 'Konteks penantian dan tindakan berikutnya.' : 'Status workflow dan jejak aktivitas project.') +
      "</p></div>" + actions + "</div>" + contextHtml +
      "<details class='pw-activity-disclosure'><summary>Riwayat aktivitas <span>" + activities.length + " terbaru</span></summary>" +
      "<ol class='pw-activity-list'>" + activityHtml + "</ol></details></section>";
  }
  window.renderProjectWorkflowHtml = renderProjectWorkflowHtml;

  function renderProjectDetail(project) {
    const id = escAttr(project.id);
    const pics = uniquePicsInProject(project);
    const docs = Array.isArray(project.comparison_docs) ? project.comparison_docs : [];
    const sows = Array.isArray(project.sows) ? project.sows : [];
    const boqCount = sows.reduce((sum, sow) => sum + (Array.isArray(sow.boqs) ? sow.boqs.length : 0), 0);
    const itemCount = sows.reduce((sum, sow) => sum + (sow.boqs || []).reduce((count, boq) => count + (Array.isArray(boq.items) ? boq.items.length : 0), 0), 0);
    const sph = projectSph(project);
    const ews = projectEwsState(project);
    const docsRows = docs.length
      ? docs.map(doc => "<div class='pw-document-row'><div><strong>" +
          escAttr(doc.vendor_name || 'Vendor tidak diketahui') + "</strong><span>" +
          fmtIdr(doc.offered_price) + "</span></div><a href='" + escAttr(doc.file_path || '#') +
          "' target='_blank' rel='noopener noreferrer'>Lihat file ↗</a></div>").join('')
      : "<div class='pw-empty'>Belum ada dokumen pembanding yang diunggah.</div>";

    let scopeHtml = '';
    sows.forEach((sow, sowIndex) => {
      const boqs = Array.isArray(sow.boqs) ? sow.boqs : [];
      scopeHtml += "<section class='pw-sow'><div class='pw-sow-title'><span>SoW " + (sowIndex + 1) +
        "</span><strong>" + escAttr(sow.name || 'Scope tanpa nama') + "</strong></div>";
      boqs.forEach((boq, boqIndex) => {
        const items = Array.isArray(boq.items) ? boq.items : [];
        scopeHtml += "<div class='pw-boq'><div class='pw-boq-title'><strong>BoQ " + (boqIndex + 1) +
          ": " + escAttr(boq.name || 'Tanpa nama') + "</strong><span>" + items.length + " item</span></div>";
        if (!items.length) {
          scopeHtml += "<div class='pw-empty'>Belum ada item pada BoQ ini.</div>";
        } else {
          scopeHtml += "<div class='pw-boq-table-wrap'><table class='pw-boq-table'><thead><tr>" +
            "<th>Item</th><th>Qty</th><th>UoM</th><th>Vendor</th><th>SPH Awal</th><th>SPH Final</th><th>Efficiency</th><th>PIC</th>" +
            "</tr></thead><tbody>";
          items.forEach(item => {
            const finalItemValue = project.sphMode === 'item'
              ? (item.sphFinal != null ? item.sphFinal : item.sphAwal)
              : null;
            const itemEfficiency = project.sphMode === 'item'
              ? efficiencyPct(item.sphAwal, finalItemValue)
              : null;
            const notes = item.notes ? "<div class='pw-item-note'>" + escAttr(item.notes) + "</div>" : '';
            const itemPics = (item.picIds || []).map(pic => "<span class='pic-chip'>" + escAttr(pic) + "</span>").join('');
            scopeHtml += "<tr><td><strong>" + (escAttr(item.product) || '—') + "</strong>" + notes +
              "</td><td>" + escAttr(item.qty ?? '—') + "</td><td>" + escAttr(item.uom || '—') +
              "</td><td>" + escAttr(item.vendor || '—') + "</td><td class='mono'>" +
              (project.sphMode === 'item' ? fmtIdr(item.sphAwal) : '—') + "</td><td class='mono'>" +
              (project.sphMode === 'item' ? fmtIdr(finalItemValue) : '—') + "</td><td class='mono'>" +
              (project.sphMode === 'item' ? fmtPct(itemEfficiency) : '—') + "</td><td>" +
              (itemPics || '—') + "</td></tr>";
          });
          scopeHtml += "</tbody></table></div>";
        }
        scopeHtml += "</div>";
      });
      scopeHtml += "</section>";
    });

    const scopeContent = scopeHtml || "<div class='pw-empty'>Scope of Work belum tersedia.</div>";
    const created = project.createdAt ? formatQueueDate(project.createdAt) : 'Tidak tersedia';
    const target = project.targetRfs ? formatQueueDate(project.targetRfs) : 'Belum ditentukan';
    const age = projectElapsedDays(project);
    const ageLabel = project.status === 'win' || project.status === 'lose' ? 'Lead time' : 'Usia project';

    return "<div class='detail-block project-workspace-detail'>" +
      "<header class='pw-header'><div><div class='pw-kicker'>PROJECT WORKSPACE</div><h3>" +
      escAttr(project.name || 'Untitled project') + "</h3><p>" +
      escAttr(project.requestorName || 'Pemohon belum ditentukan') + " · " +
      escAttr(project.requestorDept || 'Departemen belum ditentukan') +
      "</p></div><button class='mini-btn' type='button' data-project-edit-open='" + id + "'>Edit Project</button></header>" +
      "<section class='pw-overview-grid' aria-label='Ringkasan project'>" +
        "<div><small>Lead Resource</small><strong>" + escAttr(project.leadId || 'Belum ditentukan') + "</strong></div>" +
        "<div><small>Prioritas</small><strong><span class='project-priority-pill " + priorityLabel(project.priority).toLowerCase() + "'>" +
          escAttr(priorityLabel(project.priority)) + "</span></strong></div>" +
        "<div><small>EWS / Target RFS</small><strong><span class='project-ews-badge " + ews.tone + "'>" +
          escAttr(ews.label) + "</span></strong><span>" + escAttr(target) + "</span></div>" +
        "<div><small>Pipeline &amp; Progress</small><strong>" + escAttr(project.pipelineStage || 'Belum ditentukan') +
          "</strong><span>" + Math.max(0, Math.min(100, Number(project.progressPct) || 0)) + "%</span></div>" +
        "<div><small>SPH Awal → Final</small><strong>" + fmtIdr(sph.awal) + " → " + fmtIdr(sph.final) +
          "</strong><span>Efficiency " + fmtPct(efficiencyPct(sph.awal, sph.final)) + "</span></div>" +
        "<div><small>PIC Terlibat</small><strong>" + pics.length + " orang</strong><span>" +
          escAttr(pics.length ? pics.join(', ') : 'Belum ada PIC') + "</span></div>" +
        "<div><small>" + ageLabel + "</small><strong>" + (age == null ? 'Tidak tersedia' : age + ' hari') +
          "</strong><span>Dibuat " + escAttr(created) +
          (project.closedAt ? " · Selesai " + escAttr(formatQueueDate(project.closedAt)) : '') + "</span></div>" +
      "</section>" +
      "<div class='pw-workflow'>" + renderProjectWorkflowHtml(project) + "</div>" +
      "<section class='pw-section'><div class='pw-section-heading'><div><h4>Commercial Documents</h4><p>" +
        docs.length + " dokumen pembanding tersimpan</p></div><button class='mini-btn' type='button' data-pw-upload='" + id +
        "'>+ Upload</button></div><details class='pw-disclosure'><summary>Dokumen SPH Pembanding <span>" +
        docs.length + " file</span></summary><div class='pw-disclosure-content'>" + docsRows + "</div></details></section>" +
      "<section class='pw-section'><div class='pw-section-heading'><div><h4>Scope &amp; BoQ</h4><p>" +
        sows.length + " SoW · " + boqCount + " BoQ · " + itemCount + " item</p></div></div>" +
        "<details class='pw-disclosure'><summary>Lihat detail Scope of Work dan Bill of Quantity <span>" +
        itemCount + " item</span></summary><div class='pw-disclosure-content pw-scope-content'>" +
        scopeContent + (project.sphMode === 'project' ? "<div class='note'>SPH dicatat di level total project, tidak dipecah per item.</div>" : '') +
        "</div></details></section>" +
      "<details class='pw-more-actions'><summary>Aksi lanjutan</summary><div class='pw-more-actions-content'>" +
        "<button class='mini-btn' type='button' data-pw-template='" + id + "'>Template revisi BoQ</button>" +
        "<button class='mini-btn' type='button' data-pw-revise='" + id + "'>Revisi Excel BoQ</button>" +
        "<button class='mini-btn' type='button' data-pw-report='" + id + "'>Download laporan Excel</button>" +
        "<button class='mini-btn danger' type='button' data-delete-project='" + id + "'>Hapus project</button>" +
      "</div></details></div>";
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

    document.querySelectorAll('[data-project-detail-toggle]').forEach(button => {
      button.onclick = event => {
        event.preventDefault();
        event.stopPropagation();
        const id = String(button.dataset.projectDetailToggle || '');
        openProjectId = String(openProjectId) === id ? null : id;
        render();
      };
    });
    const clearFilters = document.getElementById('project-clear-filters');
    if (clearFilters) clearFilters.onclick = () => {
      searchQuery = '';
      queueFilter = 'all';
      queueSort = 'newest';
      filters.priority = 'all';
      render();
    };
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