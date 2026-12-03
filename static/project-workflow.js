// Project workflow UI. Loaded before static/script.js so the dashboard can call these helpers.
const workflowCache = new Map();
const workflowRequests = new Map();
let workflowModalOpener = null;
let workflowModalProjectId = '';

function quickUpdateValidationError(status, waitingStage, waitingFor, waitingForOther) {
  if (status !== 'no_update') return null;
  if (!String(waitingStage || '').trim()) {
    return { fieldId: 'wf-waiting-stage', message: 'Waiting Stage wajib dipilih sebelum status No Update disimpan.' };
  }
  if (!String(waitingFor || '').trim()) {
    return { fieldId: 'wf-waiting-for', message: 'Waiting For wajib dipilih sebelum status No Update disimpan.' };
  }
  if (waitingFor === 'other' && !String(waitingForOther || '').trim()) {
    return { fieldId: 'wf-waiting-other', message: 'Jelaskan pihak yang dimaksud pada pilihan Other.' };
  }
  return null;
}

function followUpValidationError(note, nextFollowUpAt) {
  if (!String(note || '').trim()) {
    return { fieldId: 'wf-note', message: 'Ringkasan Follow-up wajib diisi.' };
  }
  if (!String(nextFollowUpAt || '').trim()) {
    return { fieldId: 'wf-next-date', message: 'Next Follow-up wajib ditentukan.' };
  }
  return null;
}

function workflowLabel(value, labels) {
  return labels[value] || String(value || '—').replaceAll('_', ' ');
}

function workflowDate(value, includeTime = true) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleString('id-ID', includeTime
    ? { dateStyle: 'medium', timeStyle: 'short' }
    : { dateStyle: 'medium' });
}

function loadProjectWorkflow(projectId) {
  const id = String(projectId);
  if (workflowCache.has(id) || workflowRequests.has(id)) return;
  const requestToken = {};
  workflowRequests.set(id, requestToken);
  fetch(`/api/presourcing/projects/${encodeURIComponent(id)}/workflow`, { cache: 'no-store' })
    .then(async response => {
      const result = await response.json().catch(() => ({}));
      if (!response.ok || result.success !== true) {
        throw new Error(result.message || `Gagal memuat aktivitas (HTTP ${response.status}).`);
      }
      if (workflowRequests.get(id) !== requestToken) return;
      workflowCache.set(id, result);
      if (activeTab === 'projects' && String(openProjectId) === id) render();
    })
    .catch(error => {
      if (workflowRequests.get(id) !== requestToken) return;
      workflowCache.set(id, { load_error: error.message || 'Riwayat belum tersedia.' });
      if (activeTab === 'projects' && String(openProjectId) === id) render();
    })
    .finally(() => {
      if (workflowRequests.get(id) === requestToken) workflowRequests.delete(id);
    });
}

function renderProjectWorkflowHtml(project) {
  const id = String(project.id);
  if (!workflowCache.has(id) && !workflowRequests.has(id)) loadProjectWorkflow(id);
  const data = workflowCache.get(id);
  const isNoUpdate = project.status === 'no_update';

  let contextHtml = '<div style="color:var(--text-muted);font-size:12px;">Tidak ada konteks No Update yang aktif.</div>';
  if (isNoUpdate && data && data.waiting_context) {
    const context = data.waiting_context;
    const since = context.waiting_since ? new Date(context.waiting_since) : null;
    const age = since && !Number.isNaN(since.getTime())
      ? Math.max(0, Math.floor((Date.now() - since.getTime()) / 86400000))
      : null;
    const level = age == null ? '' : age > 14 ? 'critical' : age >= 8 ? 'warning' : 'normal';
    const stageLabels = { before_rfi: 'Before RFI', after_rfi: 'After RFI', non_rfi_other: 'Non-RFI / Other' };
    const waitingLabels = { presales: 'Presales', sales: 'Sales', customer: 'Customer', internal_presourcing: 'Internal Presourcing', other: 'Other' };
    const waitingFor = workflowLabel(context.waiting_for, waitingLabels) +
      (context.waiting_for === 'other' && context.waiting_for_other ? ` — ${escAttr(context.waiting_for_other)}` : '');
    const warningText = level === 'critical'
      ? 'Critical: belum ada respons lebih dari 14 hari.'
      : level === 'warning'
        ? 'Perlu perhatian: belum ada respons minimal 8 hari.'
        : 'Menunggu respons.';
    const warningColor = level === 'critical' ? '#B91C1C' : level === 'warning' ? '#B45309' : 'var(--text-muted)';
    contextHtml = `
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px;margin-top:8px;">
        <div><small style="color:var(--text-muted);">Waiting Stage</small><div style="font-weight:600;">${workflowLabel(context.waiting_stage, stageLabels)}</div></div>
        <div><small style="color:var(--text-muted);">Waiting For</small><div style="font-weight:600;">${waitingFor}</div></div>
        <div><small style="color:var(--text-muted);">Waiting Since</small><div style="font-weight:600;">${workflowDate(context.waiting_since)}</div></div>
        <div><small style="color:var(--text-muted);">Last Follow-up</small><div style="font-weight:600;">${workflowDate(context.last_follow_up_at)}</div></div>
        <div><small style="color:var(--text-muted);">Next Follow-up</small><div style="font-weight:600;">${workflowDate(context.next_follow_up_at, false)}</div></div>
      </div>
      <div style="font-size:12px;color:${warningColor};font-weight:600;margin-top:8px;">${warningText}${age == null ? '' : ` (${age} hari)`}</div>
    `;
  } else if (isNoUpdate && data && !data.waiting_context) {
    contextHtml = '<div style="color:#B91C1C;font-size:12px;">Konteks penantian belum tercatat. Gunakan Quick Update untuk melengkapinya.</div>';
  } else if (data && data.load_error) {
    contextHtml = `<div style="color:#B91C1C;font-size:12px;">${escAttr(data.load_error)}</div>`;
  } else if (!data) {
    contextHtml = '<div style="color:var(--text-muted);font-size:12px;">Memuat ringkasan aktivitas…</div>';
  }

  const activities = data && Array.isArray(data.activities) ? data.activities.slice(-8).reverse() : [];
  const activityLabels = {
    status_change: 'Perubahan Status',
    quick_update: 'Quick Update',
    follow_up: 'Follow-up',
    response_received: 'Response Received'
  };
  const historyHtml = activities.length
    ? activities.map(item => `
        <div style="padding:8px 0;border-top:1px solid var(--border-soft);">
          <div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;">
            <strong style="font-size:12px;">${workflowLabel(item.activity_type, activityLabels)}</strong>
            <small style="color:var(--text-muted);">${workflowDate(item.created_at)}</small>
          </div>
          <div style="font-size:12px;margin-top:3px;">${escAttr(item.note || '—')}</div>
          <small style="color:var(--text-muted);">${escAttr(item.actor_username || '—')}</small>
        </div>
      `).join('')
    : data && !data.load_error
      ? '<div style="font-size:12px;color:var(--text-muted);padding-top:8px;">Belum ada aktivitas yang tercatat.</div>'
      : '';

  return `
    <section style="margin:14px 0;padding:14px;border:1px solid var(--border);border-radius:8px;background:var(--surface,#fff);">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
        <strong style="font-size:13px;">Project Status &amp; Follow-up</strong>
        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          <button class="mini-btn" type="button" data-workflow-quick="${escAttr(id)}">Quick Update</button>
          ${isNoUpdate ? `
            <button class="mini-btn" type="button" data-workflow-followup="${escAttr(id)}">Record Follow-up</button>
            <button class="mini-btn" type="button" data-workflow-response="${escAttr(id)}">Response Received</button>
          ` : ''}
        </div>
      </div>
      ${contextHtml}
      <div style="margin-top:12px;">
        <div style="font-size:12px;font-weight:600;margin-bottom:2px;">Activity History</div>
        ${historyHtml}
      </div>
    </section>
  `;
}

function rememberWorkflowModalOpener(button, projectId) {
  workflowModalOpener = button || null;
  workflowModalProjectId = String(projectId || '');
}

function restoreWorkflowModalFocus() {
  const opener = workflowModalOpener;
  const projectId = workflowModalProjectId;
  workflowModalOpener = null;
  workflowModalProjectId = '';
  window.requestAnimationFrame(() => {
    let target = opener && opener.isConnected ? opener : null;
    if (!target && projectId) {
      const actions = ['data-workflow-quick', 'data-workflow-followup', 'data-workflow-response'];
      target = Array.from(document.querySelectorAll(actions.map(name => '[' + name + ']').join(',')))
        .find(element => actions.some(name => String(element.getAttribute(name) || '') === projectId)) || null;
    }
    if (target && typeof target.focus === 'function') target.focus();
  });
}

function wireProjectWorkflowEvents() {
  document.querySelectorAll('[data-workflow-quick]').forEach(button => {
    button.onclick = event => {
      event.preventDefault();
      event.stopPropagation();
      rememberWorkflowModalOpener(button, button.dataset.workflowQuick);
      openProjectWorkflowModal(button.dataset.workflowQuick, 'quick');
    };
  });
  document.querySelectorAll('[data-workflow-followup]').forEach(button => {
    button.onclick = event => {
      event.preventDefault();
      event.stopPropagation();
      rememberWorkflowModalOpener(button, button.dataset.workflowFollowup);
      openProjectWorkflowModal(button.dataset.workflowFollowup, 'followup');
    };
  });
  document.querySelectorAll('[data-workflow-response]').forEach(button => {
    button.onclick = event => {
      event.preventDefault();
      event.stopPropagation();
      rememberWorkflowModalOpener(button, button.dataset.workflowResponse);
      openProjectWorkflowModal(button.dataset.workflowResponse, 'response');
    };
  });
}

function closeProjectWorkflowModal(restoreFocus = true) {
  document.getElementById('project-workflow-modal')?.remove();
  if (restoreFocus) restoreWorkflowModalFocus();
}

function openProjectWorkflowModal(projectId, kind) {
  const id = String(projectId);
  const project = projects.find(item => String(item.id) === id);
  if (!project) return;
  const data = workflowCache.get(id) || {};
  const context = data.waiting_context || {};
  workflowModalProjectId = id;
  const title = kind === 'quick' ? 'Quick Update' : kind === 'followup' ? 'Record Follow-up' : 'Response Received';

  let body = '';
  if (kind === 'quick') {
    const initialStatus = ['ongoing', 'no_update', 'win', 'lose'].includes(project.status) ? project.status : 'ongoing';
    body = `
      <div class="field"><label for="wf-status">Status</label>
        <select id="wf-status" required aria-describedby="wf-error">
          <option value="ongoing" ${initialStatus === 'ongoing' ? 'selected' : ''}>Ongoing</option>
          <option value="no_update" ${initialStatus === 'no_update' ? 'selected' : ''}>No Update</option>
          <option value="win" ${initialStatus === 'win' ? 'selected' : ''}>Win</option>
          <option value="lose" ${initialStatus === 'lose' ? 'selected' : ''}>Lose</option>
        </select>
      </div>
      <div id="wf-waiting-fields" style="display:${initialStatus === 'no_update' ? 'block' : 'none'};">
        <div class="field"><label for="wf-waiting-stage">Waiting Stage</label>
          <select id="wf-waiting-stage" aria-describedby="wf-error">
            <option value="">Pilih stage</option>
            <option value="before_rfi" ${context.waiting_stage === 'before_rfi' ? 'selected' : ''}>Before RFI</option>
            <option value="after_rfi" ${context.waiting_stage === 'after_rfi' ? 'selected' : ''}>After RFI</option>
            <option value="non_rfi_other" ${context.waiting_stage === 'non_rfi_other' ? 'selected' : ''}>Non-RFI / Other</option>
          </select>
        </div>
        <div class="field"><label for="wf-waiting-for">Waiting For</label>
          <select id="wf-waiting-for" aria-describedby="wf-error">
            <option value="">Pilih pihak</option>
            <option value="presales" ${context.waiting_for === 'presales' ? 'selected' : ''}>Presales</option>
            <option value="sales" ${context.waiting_for === 'sales' ? 'selected' : ''}>Sales</option>
            <option value="customer" ${context.waiting_for === 'customer' ? 'selected' : ''}>Customer</option>
            <option value="internal_presourcing" ${context.waiting_for === 'internal_presourcing' ? 'selected' : ''}>Internal Presourcing</option>
            <option value="other" ${context.waiting_for === 'other' ? 'selected' : ''}>Other</option>
          </select>
        </div>
        <div class="field" id="wf-other-wrap" style="display:${context.waiting_for === 'other' ? 'block' : 'none'};">
          <label for="wf-waiting-other">Keterangan Other</label>
          <input id="wf-waiting-other" maxlength="300" aria-describedby="wf-error" value="${escAttr(context.waiting_for_other || '')}">
        </div>
      </div>
      <div class="field"><label for="wf-note">Ringkasan / Catatan (opsional)</label><textarea id="wf-note" rows="3" maxlength="5000"></textarea></div>
    `;
  } else if (kind === 'followup') {
    body = `
      <div class="field"><label for="wf-note">Ringkasan Follow-up</label><textarea id="wf-note" rows="4" maxlength="5000" required></textarea></div>
      <div class="field"><label for="wf-next-date">Next Follow-up</label><input id="wf-next-date" type="date" required value="${escAttr(context.next_follow_up_at || '')}"></div>
      <small style="color:var(--text-muted);">Last Follow-up akan dicatat otomatis saat disimpan.</small>
    `;
  } else {
    body = `
      <div class="field"><label for="wf-note">Catatan Response (opsional)</label><textarea id="wf-note" rows="3" maxlength="5000"></textarea></div>
      <small style="color:var(--text-muted);">Status akan berubah dari No Update menjadi Ongoing. Riwayat penantian tetap disimpan.</small>
    `;
  }

  document.body.insertAdjacentHTML('beforeend', `
    <div class="overlay" id="project-workflow-modal" style="z-index:120;">
      <div class="modal pw-workflow-modal" role="dialog" aria-modal="true" aria-labelledby="wf-modal-title" tabindex="-1" style="max-width:520px;">
        <div class="modal-hd"><h3 id="wf-modal-title">${title} · ${escAttr(project.name || id)}</h3><button class="mini-btn" type="button" id="wf-close">Tutup</button></div>
        <div class="modal-body">${body}<div class="pw-workflow-form-error" id="wf-error" role="alert" tabindex="-1" hidden></div></div>
        <div class="modal-ft"><button class="btn-ghost" type="button" id="wf-cancel">Batal</button><button class="btn-primary" type="button" id="wf-submit">Simpan</button></div>
      </div>
    </div>
  `);

  const overlay = document.getElementById('project-workflow-modal');
  const dialog = overlay.querySelector('.pw-workflow-modal');
  const clearWorkflowError = () => {
    const error = document.getElementById('wf-error');
    if (error) {
      error.textContent = '';
      error.hidden = true;
      error.removeAttribute('tabindex');
    }
    dialog.querySelectorAll('[aria-invalid="true"]').forEach(field => field.removeAttribute('aria-invalid'));
  };
  const showWorkflowError = (message, fieldId = '') => {
    const error = document.getElementById('wf-error');
    if (error) {
      error.textContent = message;
      error.hidden = false;
    }
    const field = fieldId ? document.getElementById(fieldId) : null;
    if (field) {
      field.setAttribute('aria-invalid', 'true');
      field.focus();
    } else if (error) {
      error.setAttribute('tabindex', '-1');
      error.focus();
    }
  };

  document.getElementById('wf-close').onclick = () => closeProjectWorkflowModal();
  document.getElementById('wf-cancel').onclick = () => closeProjectWorkflowModal();
  overlay.onclick = event => { if (event.target === overlay) closeProjectWorkflowModal(); };
  overlay.addEventListener('input', event => {
    if (event.target && event.target.matches('input, select, textarea')) clearWorkflowError();
  });
  overlay.addEventListener('change', event => {
    if (event.target && event.target.matches('input, select, textarea')) clearWorkflowError();
  });
  dialog.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      event.preventDefault();
      closeProjectWorkflowModal();
      return;
    }
    if (event.key !== 'Tab') return;
    const focusable = Array.from(dialog.querySelectorAll(
      "a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])"
    )).filter(element => !element.hidden && element.getClientRects().length > 0);
    if (!focusable.length) {
      event.preventDefault();
      dialog.focus();
      return;
    }
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && (document.activeElement === first || !dialog.contains(document.activeElement))) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (document.activeElement === last || !dialog.contains(document.activeElement))) {
      event.preventDefault();
      first.focus();
    }
  });
  const initialFocus = kind === 'quick' ? document.getElementById('wf-status') : document.getElementById('wf-note');
  window.requestAnimationFrame(() => {
    if (dialog.isConnected && initialFocus) initialFocus.focus();
  });

  if (kind === 'quick') {
    const status = document.getElementById('wf-status');
    const waiting = document.getElementById('wf-waiting-fields');
    const party = document.getElementById('wf-waiting-for');
    const otherWrap = document.getElementById('wf-other-wrap');
    const stage = document.getElementById('wf-waiting-stage');
    const other = document.getElementById('wf-waiting-other');
    const syncWaitingFields = () => {
      const visible = status.value === 'no_update';
      waiting.style.display = visible ? 'block' : 'none';
      stage.required = visible;
      party.required = visible;
      other.required = visible && party.value === 'other';
      otherWrap.style.display = party.value === 'other' && visible ? 'block' : 'none';
    };
    status.onchange = syncWaitingFields;
    party.onchange = syncWaitingFields;
    syncWaitingFields();
  }

  document.getElementById('wf-submit').onclick = async () => {
    const note = document.getElementById('wf-note')?.value || '';
    let endpoint = '';
    let payload = { note };
    if (kind === 'quick') {
      const status = document.getElementById('wf-status').value;
      payload.status = status;
      if (status === 'no_update') {
        payload.waiting_stage = document.getElementById('wf-waiting-stage').value;
        payload.waiting_for = document.getElementById('wf-waiting-for').value;
        payload.waiting_for_other = document.getElementById('wf-waiting-other').value;
      }
      const validationError = quickUpdateValidationError(
        status, payload.waiting_stage, payload.waiting_for, payload.waiting_for_other
      );
      if (validationError) {
        showWorkflowError(validationError.message, validationError.fieldId);
        return;
      }
      endpoint = 'quick-update';
    } else if (kind === 'followup') {
      payload.next_follow_up_at = document.getElementById('wf-next-date').value;
      const validationError = followUpValidationError(note, payload.next_follow_up_at);
      if (validationError) {
        showWorkflowError(validationError.message, validationError.fieldId);
        return;
      }
      endpoint = 'follow-ups';
    } else {
      endpoint = 'response-received';
    }

    const submit = document.getElementById('wf-submit');
    submit.disabled = true;
    submit.textContent = 'Menyimpan…';
    try {
      const response = await fetch(`/api/presourcing/projects/${encodeURIComponent(id)}/${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || result.success !== true) {
        throw new Error(result.message || `Gagal menyimpan (HTTP ${response.status}).`);
      }
      const expectedStatus = kind === 'response' ? 'ongoing' : payload.status || project.status;
      closeProjectWorkflowModal(false);
      workflowCache.delete(id);
      const refreshed = await loadAll();
      const refreshedProject = projects.find(item => String(item.id) === id);
      if (!refreshed || !refreshedProject || refreshedProject.status !== expectedStatus) {
        alert('Permintaan berhasil diterima, tetapi dashboard belum dapat memastikan status terbaru. Muat ulang dashboard dan periksa status Project sebelum melanjutkan.');
      }
      restoreWorkflowModalFocus();
    } catch (error) {
      showWorkflowError(error.message || 'Gagal menyimpan aktivitas project.');
      submit.disabled = false;
      submit.textContent = 'Simpan';
    }
  };
}
