(function () {
  'use strict';

  if (typeof render !== 'function' || typeof wireEvents !== 'function' || typeof projects === 'undefined') {
    console.error('Projects workspace enhancement could not initialize: dashboard globals are unavailable.');
    return;
  }

  const baseWireEvents = wireEvents;
  const baseProjectModalHtml = projectModalHtml;
  const baseWireModalEvents = wireModalEvents;
  const baseSyncModalData = syncModalData;

  let pendingFormDisclosure = null;
  let trackedProjectModalData = null;
  let projectFormDirty = false;
  let projectFormSaving = false;
  let itemEditorState = null;
  let projectModalOpener = null;
  let projectModalOpenerProjectId = '';
  let projectModalInitialRequired = null;
  let projectModalInitialSows = [];
  let searchRenderTimer = null;

  function resolveItemPriceState(unitValue, qtyValue, existingTotal, clear = false) {
    if (clear) return { unit: null, total: null };
    const raw = unitValue == null ? '' : String(unitValue).trim();
    if (!raw) {
      return {
        unit: null,
        total: existingTotal == null ? null : Number(existingTotal)
      };
    }
    const unit = Number(raw);
    const qty = Number(qtyValue);
    if (!Number.isFinite(unit) || unit < 0) throw new Error('Harga per unit harus angka nol atau lebih.');
    if (!Number.isFinite(qty) || qty < 0) throw new Error('Qty harus angka nol atau lebih.');
    return { unit, total: unit * qty };
  }

  function cloneWorkspaceValue(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function markProjectFormDirty() {
    if (modal && modal.type === 'project') projectFormDirty = true;
  }

  document.addEventListener('input', event => {
    if (event.target && event.target.closest && event.target.closest('.pw-project-overlay .project-modal')) {
      markProjectFormDirty();
    }
  }, true);
  document.addEventListener('change', event => {
    if (event.target && event.target.closest && event.target.closest('.pw-project-overlay .project-modal')) {
      markProjectFormDirty();
    }
  }, true);
  window.addEventListener('beforeunload', event => {
    if (projectFormDirty || (itemEditorState && itemEditorState.dirty)) {
      event.preventDefault();
      event.returnValue = '';
    }
  });

  document.addEventListener('click', event => {
    const opener = event.target && event.target.closest
      ? event.target.closest('#btn-new-project, [data-edit-project], [data-project-edit-open]')
      : null;
    if (opener) {
      projectModalOpener = opener;
      projectModalOpenerProjectId = String(
        opener.getAttribute('data-edit-project') ||
        opener.getAttribute('data-project-edit-open') ||
        ''
      );
    }
  }, true);

  function restoreProjectModalFocus() {
    const opener = projectModalOpener;
    const projectId = projectModalOpenerProjectId;
    projectModalOpener = null;
    projectModalOpenerProjectId = '';
    window.requestAnimationFrame(() => {
      let target = opener && opener.isConnected ? opener : null;
      if (!target && projectId) {
        target = Array.from(document.querySelectorAll('[data-edit-project], [data-project-edit-open]'))
          .find(element =>
            String(element.getAttribute('data-edit-project') || element.getAttribute('data-project-edit-open') || '') === projectId
          ) || null;
      }
      if (!target) target = document.getElementById('btn-new-project');
      if (target && typeof target.focus === 'function') target.focus();
    });
  }


  function projectRequiredFieldError(data, isNew, initial) {
    const fields = [
      { id: 'm-name', key: 'name', label: 'Nama Project' },
      { id: 'm-req-name', key: 'requestorName', label: 'Pemohon' },
      { id: 'm-req-dept', key: 'requestorDept', label: 'Departemen' }
    ];
    for (const field of fields) {
      const value = String(data && data[field.key] != null ? data[field.key] : '').trim();
      const original = String(initial && initial[field.key] != null ? initial[field.key] : '').trim();
      if ((isNew || value !== original) && !value) {
        return { id: field.id, message: field.label + ' wajib diisi.' };
      }
    }
    return null;
  }

  function scopeItemHasContent(item) {
    if (!item || typeof item !== 'object') return false;
    const textFields = ['product', 'uom', 'vendor', 'notes'];
    if (textFields.some(key => String(item[key] == null ? '' : item[key]).trim() !== '')) return true;
    const qty = item.qty == null || item.qty === '' ? null : Number(item.qty);
    if (qty != null && (!Number.isFinite(qty) || qty !== 1)) return true;
    if ((Array.isArray(item.picIds) ? item.picIds : []).some(value => String(value || '').trim())) return true;
    return ['sphAwalUnit', 'sphFinalUnit', 'sphAwal', 'sphFinal'].some(key =>
      item[key] != null && item[key] !== ''
    );
  }

  function scopeItemChanged(item, original) {
    if (!original) return true;
    const fields = ['product', 'qty', 'uom', 'vendor', 'notes', 'sphAwalUnit', 'sphFinalUnit', 'sphAwal', 'sphFinal'];
    if (fields.some(key => String(item && item[key] != null ? item[key] : '') !==
      String(original[key] != null ? original[key] : ''))) return true;
    return JSON.stringify(Array.isArray(item && item.picIds) ? item.picIds : []) !==
      JSON.stringify(Array.isArray(original.picIds) ? original.picIds : []);
  }

  function normalizeProjectScopeTree(sows, originalSows) {
    const originalSowById = new Map((Array.isArray(originalSows) ? originalSows : [])
      .filter(item => item && item.id != null).map(item => [String(item.id), item]));
    const normalizedSows = [];
    const currentSows = Array.isArray(sows) ? sows : [];

    for (let si = 0; si < currentSows.length; si++) {
      const sow = currentSows[si] || {};
      const originalSow = sow.id == null ? null : originalSowById.get(String(sow.id));
      const originalBoqById = new Map((originalSow && Array.isArray(originalSow.boqs) ? originalSow.boqs : [])
        .filter(item => item && item.id != null).map(item => [String(item.id), item]));
      const normalizedBoqs = [];
      let descendantChanged = false;
      const currentBoqs = Array.isArray(sow.boqs) ? sow.boqs : [];

      for (let bi = 0; bi < currentBoqs.length; bi++) {
        const boq = currentBoqs[bi] || {};
        const originalBoq = boq.id == null ? null : originalBoqById.get(String(boq.id));
        const originalItemById = new Map((originalBoq && Array.isArray(originalBoq.items) ? originalBoq.items : [])
          .filter(item => item && item.id != null).map(item => [String(item.id), item]));
        const normalizedItems = [];
        let itemsChanged = false;
        const currentItems = Array.isArray(boq.items) ? boq.items : [];

        for (let ii = 0; ii < currentItems.length; ii++) {
          const item = currentItems[ii] || {};
          if (!scopeItemHasContent(item)) continue;
          const originalItem = item.id == null ? null : originalItemById.get(String(item.id));
          const changed = scopeItemChanged(item, originalItem);
          if (changed && !String(item.product || '').trim()) {
            return {
              sows: currentSows,
              error: {
                message: 'Nama produk / service wajib diisi untuk item yang sudah mulai diisi.',
                selector: ".it-product[data-path='" + si + ':' + bi + ':' + ii + "']"
              }
            };
          }
          const qtyChanged = !originalItem ||
            String(item.qty == null ? '' : item.qty) !== String(originalItem.qty == null ? '' : originalItem.qty);
          if (qtyChanged) {
            const qty = item.qty == null || item.qty === '' ? NaN : Number(item.qty);
            if (!Number.isFinite(qty) || qty < 0) {
              return {
                sows: currentSows,
                error: {
                  message: 'Qty harus berupa angka nol atau lebih.',
                  selector: ".it-qty[data-path='" + si + ':' + bi + ':' + ii + "']"
                }
              };
            }
          }
          if (changed) itemsChanged = true;
          normalizedItems.push(item);
        }

        const boqName = String(boq.name || '').trim();
        const boqChanged = !originalBoq ||
          boqName !== String(originalBoq.name || '').trim() ||
          itemsChanged ||
          normalizedItems.length !== (Array.isArray(originalBoq && originalBoq.items) ? originalBoq.items.filter(scopeItemHasContent).length : 0);
        const boqHasContent = Boolean(boqName || normalizedItems.length);
        if (!boqHasContent) continue;
        if (boqChanged && !boqName) {
          return {
            sows: currentSows,
            error: {
              message: 'Nama BoQ wajib diisi untuk scope yang mulai dilengkapi.',
              selector: ".boq-name[data-si='" + si + "'][data-bi='" + bi + "']"
            }
          };
        }
        if (boqChanged && !normalizedItems.length) {
          return {
            sows: currentSows,
            error: {
              message: 'Tambahkan minimal satu item produk / service pada BoQ ini.',
              selector: ".boq-name[data-si='" + si + "'][data-bi='" + bi + "']"
            }
          };
        }
        if (boqChanged) descendantChanged = true;
        normalizedBoqs.push({ ...boq, items: normalizedItems });
      }

      const sowName = String(sow.name || '').trim();
      const sowChanged = !originalSow ||
        sowName !== String(originalSow.name || '').trim() ||
        descendantChanged ||
        normalizedBoqs.length !== (Array.isArray(originalSow && originalSow.boqs) ? originalSow.boqs.filter(boq => {
          const originalItems = Array.isArray(boq.items) ? boq.items : [];
          return String(boq.name || '').trim() || originalItems.some(scopeItemHasContent);
        }).length : 0);
      const sowHasContent = Boolean(sowName || normalizedBoqs.length);
      if (!sowHasContent) continue;
      if (sowChanged && !sowName) {
        return {
          sows: currentSows,
          error: {
            message: 'Nama Scope of Work wajib diisi untuk scope yang mulai dilengkapi.',
            selector: ".sow-name[data-si='" + si + "']"
          }
        };
      }
      if (sowChanged && !normalizedBoqs.length) {
        return {
          sows: currentSows,
          error: {
            message: 'Tambahkan minimal satu BoQ pada Scope of Work ini.',
            selector: ".sow-name[data-si='" + si + "']"
          }
        };
      }
      normalizedSows.push({ ...sow, boqs: normalizedBoqs });
    }
    return { sows: normalizedSows, error: null };
  }

  function normalizeProjectScopeForSave(data, isNew, originalSows) {
    const currentSows = Array.isArray(data && data.sows) ? data.sows : [];
    if (!data || data.sphMode !== 'item') {
      return { sows: isNew ? [] : currentSows, error: null };
    }
    return normalizeProjectScopeTree(currentSows, originalSows);
  }

  function showProjectFieldError(error) {
    const input = document.getElementById(error.id);
    const message = document.getElementById(error.id + '-error');
    if (input) input.setAttribute('aria-invalid', 'true');
    if (message) {
      message.textContent = error.message;
      message.hidden = false;
    }
    if (input) input.focus();
  }

  function clearProjectFieldError(id) {
    const input = document.getElementById(id);
    const message = document.getElementById(id + '-error');
    if (input) input.removeAttribute('aria-invalid');
    if (message) {
      message.textContent = '';
      message.hidden = true;
    }
  }

  function clearProjectScopeError() {
    const message = document.getElementById('pw-scope-validation-message');
    if (message) {
      message.textContent = '';
      message.hidden = true;
    }
    document.querySelectorAll('[data-pw-scope-invalid="true"]').forEach(target => {
      target.removeAttribute('aria-invalid');
      target.removeAttribute('data-pw-scope-invalid');
      const describedBy = String(target.getAttribute('aria-describedby') || '')
        .split(/\\s+/).filter(id => id && id !== 'pw-scope-validation-message');
      if (describedBy.length) target.setAttribute('aria-describedby', describedBy.join(' '));
      else target.removeAttribute('aria-describedby');
    });
  }

  function showProjectScopeError(error) {
    clearProjectScopeError();
    const message = document.getElementById('pw-scope-validation-message');
    if (message) {
      message.textContent = error.message;
      message.hidden = false;
    }
    if (!error.selector) return;
    const target = document.querySelector(error.selector);
    if (!target) return;
    target.setAttribute('aria-invalid', 'true');
    target.setAttribute('data-pw-scope-invalid', 'true');
    const describedBy = String(target.getAttribute('aria-describedby') || '').split(/\\s+/).filter(Boolean);
    if (!describedBy.includes('pw-scope-validation-message')) describedBy.push('pw-scope-validation-message');
    target.setAttribute('aria-describedby', describedBy.join(' '));
    let parent = target.parentElement;
    while (parent) {
      if (parent.tagName === 'DETAILS') parent.open = true;
      if (parent.classList && parent.classList.contains('pw-project-overlay')) break;
      parent = parent.parentElement;
    }
    target.focus();
  }

  function findProjectItem(project, state) {
    const sows = Array.isArray(project.sows) ? project.sows : [];
    const sow = sows[state.si];
    const boq = sow && Array.isArray(sow.boqs) ? sow.boqs[state.bi] : null;
    const item = boq && Array.isArray(boq.items) ? boq.items[state.ii] : null;
    if (item && (!state.itemId || String(item.id || '') === String(state.itemId))) {
      return { si: state.si, bi: state.bi, ii: state.ii, item };
    }
    if (state.itemId) {
      for (let si = 0; si < sows.length; si++) {
        const boqs = Array.isArray(sows[si].boqs) ? sows[si].boqs : [];
        for (let bi = 0; bi < boqs.length; bi++) {
          const items = Array.isArray(boqs[bi].items) ? boqs[bi].items : [];
          for (let ii = 0; ii < items.length; ii++) {
            if (String(items[ii].id || '') === String(state.itemId)) {
              return { si, bi, ii, item: items[ii] };
            }
          }
        }
      }
    }
    return null;
  }

  function itemEditorTotal(kind) {
    if (!itemEditorState) return null;
    const state = itemEditorState;
    if (state['clear' + kind]) return null;
    const unit = state.draft[kind === 'Awal' ? 'sphAwalUnit' : 'sphFinalUnit'];
    const currentTotal = state.draft[kind === 'Awal' ? 'sphAwal' : 'sphFinal'];
    if (unit == null || unit === '') return currentTotal == null ? null : Number(currentTotal);
    return calculateUiSphTotal(state.draft.qty, unit);
  }

  function renderItemEditorPicList() {
    const state = itemEditorState;
    const list = document.getElementById('pw-item-editor-pic-options');
    const search = document.getElementById('pw-item-editor-pic-search');
    if (!state || !list) return;

    const names = [];
    const seen = new Set();
    [...(Array.isArray(team) ? team : []), ...(state.draft.picIds || [])].forEach(name => {
      const clean = String(name || '').trim();
      const key = clean.toLocaleLowerCase('id-ID');
      if (clean && !seen.has(key)) {
        seen.add(key);
        names.push(clean);
      }
    });
    const query = String(search ? search.value : '').trim().toLocaleLowerCase('id-ID');
    const visible = names.filter(name => name.toLocaleLowerCase('id-ID').includes(query));
    list.innerHTML = visible.length
      ? visible.map(name => {
          const selected = (state.draft.picIds || []).includes(name);
          return "<button type='button' class='pw-item-pic-option " + (selected ? 'selected' : '') +
            "' data-item-pic-select='" + escAttr(name) + "' aria-pressed='" + selected + "'>" +
            "<span class='pw-item-pic-check'>" + (selected ? '✓' : '+') + "</span>" +
            escAttr(name) + "</button>";
        }).join('')
      : "<div class='pw-item-editor-empty'>Tidak ada anggota tim yang cocok.</div>";

    const selected = document.getElementById('pw-item-editor-pic-selected');
    if (selected) {
      selected.innerHTML = (state.draft.picIds || []).length
        ? state.draft.picIds.map(name => "<span class='pw-item-pic-chip'>" + escAttr(name) + "</span>").join('')
        : "<span class='pw-item-editor-muted'>Belum ada PIC dipilih.</span>";
    }
    const count = document.getElementById('pw-item-editor-pic-count');
    if (count) count.textContent = (state.draft.picIds || []).length + ' PIC dipilih';
  }

  function updateItemEditorTotals() {
    const state = itemEditorState;
    if (!state) return;
    const awal = itemEditorTotal('Awal');
    const final = itemEditorTotal('Final');
    const awalEl = document.getElementById('pw-item-editor-awal-total');
    const finalEl = document.getElementById('pw-item-editor-final-total');
    const effEl = document.getElementById('pw-item-editor-efficiency');
    if (awalEl) awalEl.textContent = fmtIdr(awal);
    if (finalEl) finalEl.textContent = fmtIdr(final);
    if (effEl) {
      const efficiency = efficiencyPct(awal, final == null ? awal : final);
      effEl.textContent = efficiency == null ? '—' : fmtPct(efficiency);
      effEl.classList.toggle('positive', efficiency != null && efficiency >= 0);
      effEl.classList.toggle('negative', efficiency != null && efficiency < 0);
    }
    const awalLegacy = document.getElementById('pw-item-editor-awal-legacy');
    const finalLegacy = document.getElementById('pw-item-editor-final-legacy');
    if (awalLegacy) awalLegacy.hidden = !(state.draft.sphAwalUnit == null && state.draft.sphAwal != null && !state.clearAwal);
    if (finalLegacy) finalLegacy.hidden = !(state.draft.sphFinalUnit == null && state.draft.sphFinal != null && !state.clearFinal);
  }

  function setItemEditorError(message) {
    const node = document.getElementById('pw-item-editor-message');
    if (node) {
      node.textContent = message || '';
      node.hidden = !message;
    }
  }

  function renderProjectItemEditor() {
    const state = itemEditorState;
    if (!state) return;
    const project = projects.find(item => String(item.id) === String(state.projectId));
    if (!project) return;
    const location = findProjectItem(project, state);
    if (!location) return;
    const item = state.draft;
    const sow = project.sows[location.si];
    const boq = sow.boqs[location.bi];
    const isItemMode = project.sphMode === 'item';
    const overlay = document.getElementById('pw-item-editor-overlay');
    if (overlay) overlay.remove();

    const html = "<div class='pw-item-editor-overlay' id='pw-item-editor-overlay'>" +
      "<section class='pw-item-editor-dialog' role='dialog' aria-modal='true' aria-labelledby='pw-item-editor-title'>" +
        "<header class='pw-item-editor-header'><div><span class='pw-kicker'>EDIT ITEM</span>" +
          "<h2 id='pw-item-editor-title'>" + escAttr(item.product || 'Item tanpa nama') + "</h2>" +
          "<p>" + escAttr(project.name || 'Project') + " · " + escAttr(sow.name || 'SoW tanpa nama') +
          " · " + escAttr(boq.name || 'BoQ tanpa nama') + "</p></div>" +
          "<button type='button' class='pw-item-editor-close' data-item-editor-close aria-label='Tutup'>×</button></header>" +
        "<div class='pw-item-editor-body'>" +
          "<div class='pw-item-editor-section'><div class='pw-item-editor-section-title'>Informasi produk</div>" +
            "<label class='pw-item-field pw-item-field-wide'><span>Nama produk / service *</span>" +
              "<input data-item-field='product' value='" + escAttr(item.product || '') + "' placeholder='Nama produk atau service' required></label>" +
            "<div class='pw-item-editor-grid three'>" +
              "<label class='pw-item-field'><span>Qty *</span><input type='number' min='0' step='any' data-item-field='qty' value='" + escAttr(item.qty ?? 1) + "'></label>" +
              "<label class='pw-item-field'><span>UoM</span><input data-item-field='uom' value='" + escAttr(item.uom || '') + "' placeholder='Unit'></label>" +
              "<label class='pw-item-field'><span>Vendor</span><input data-item-field='vendor' value='" + escAttr(item.vendor || '') + "' placeholder='Nama vendor'></label>" +
            "</div>" +
            "<label class='pw-item-field pw-item-field-wide'><span>Catatan / spesifikasi</span><textarea rows='3' data-item-field='notes' placeholder='Catatan tambahan (opsional)'>" + escAttr(item.notes || '') + "</textarea></label>" +
          "</div>" +
          "<div class='pw-item-editor-section'><div class='pw-item-editor-section-title'>Harga dan perhitungan</div>" +
            (isItemMode
              ? "<div class='pw-item-editor-grid two'>" +
                  "<div class='pw-item-price-card'><label class='pw-item-field'><span>SPH Awal / Unit</span>" +
                    "<input type='number' min='0' step='any' data-item-field='sphAwalUnit' value='" + escAttr(item.sphAwalUnit ?? '') + "' placeholder='Harga per unit'></label>" +
                    "<div class='pw-item-total-row'><span>Total tersimpan / terhitung</span><strong id='pw-item-editor-awal-total'>" + fmtIdr(item.sphAwal) + "</strong></div>" +
                    "<small class='pw-item-editor-legacy' id='pw-item-editor-awal-legacy' " + (item.sphAwalUnit == null && item.sphAwal != null ? '' : 'hidden') + ">Data lama menyimpan total langsung. Total ini akan dipertahankan jika harga per unit dibiarkan kosong.</small>" +
                    "<button type='button' class='pw-item-clear-price' data-item-clear-price='Awal'>Hapus SPH Awal</button></div>" +
                  "<div class='pw-item-price-card'><label class='pw-item-field'><span>SPH Final / Unit</span>" +
                    "<input type='number' min='0' step='any' data-item-field='sphFinalUnit' value='" + escAttr(item.sphFinalUnit ?? '') + "' placeholder='Harga per unit'></label>" +
                    "<div class='pw-item-total-row'><span>Total tersimpan / terhitung</span><strong id='pw-item-editor-final-total'>" + fmtIdr(item.sphFinal) + "</strong></div>" +
                    "<small class='pw-item-editor-legacy' id='pw-item-editor-final-legacy' " + (item.sphFinalUnit == null && item.sphFinal != null ? '' : 'hidden') + ">Data lama menyimpan total langsung. Total ini akan dipertahankan jika harga per unit dibiarkan kosong.</small>" +
                    "<button type='button' class='pw-item-clear-price' data-item-clear-price='Final'>Hapus SPH Final</button></div>" +
                "</div>" +
                "<div class='pw-item-editor-efficiency'>Efficiency <strong id='pw-item-editor-efficiency'>—</strong></div>"
              : "<div class='pw-item-editor-legacy-mode'>Project ini menggunakan Mode SPH Manual Total Project. Harga SPH diatur pada tingkat project, bukan per item.</div>") +
          "</div>" +
          "<div class='pw-item-editor-section'><div class='pw-item-editor-section-title'>PIC item</div>" +
            "<div class='pw-item-editor-pic-head'><strong>Anggota yang bertanggung jawab</strong><span id='pw-item-editor-pic-count'>" + (item.picIds || []).length + " PIC dipilih</span></div>" +
            "<input id='pw-item-editor-pic-search' class='pw-item-editor-search' type='search' placeholder='Cari nama anggota tim…' autocomplete='off'>" +
            "<div class='pw-item-editor-selected' id='pw-item-editor-pic-selected'></div>" +
            "<div class='pw-item-editor-pic-options' id='pw-item-editor-pic-options'></div>" +
          "</div>" +
          "<div class='pw-item-editor-message' id='pw-item-editor-message' role='alert' hidden></div>" +
        "</div>" +
        "<footer class='pw-item-editor-footer'><button type='button' class='pw-item-delete' data-item-editor-delete>Hapus Item</button>" +
          "<div><button type='button' class='mini-btn' data-item-editor-close>Batal</button>" +
          "<button type='button' class='btn-primary' data-item-editor-save>Simpan Item</button></div></footer>" +
      "</section></div>";

    document.body.insertAdjacentHTML('beforeend', html);
    renderItemEditorPicList();
    updateItemEditorTotals();
    bindProjectItemEditor();
  }

  function closeProjectItemEditor(force = false) {
    if (!itemEditorState || (itemEditorState.saving && !force)) return;
    if (!force && itemEditorState.dirty &&
        !window.confirm('Perubahan Item belum disimpan. Tutup tanpa menyimpan?')) return;
    const overlay = document.getElementById('pw-item-editor-overlay');
    if (overlay) overlay.remove();
    itemEditorState = null;
  }

  function bindProjectItemEditor() {
    const overlay = document.getElementById('pw-item-editor-overlay');
    if (!overlay) return;

    overlay.addEventListener('input', event => {
      const target = event.target;
      if (target.id === 'pw-item-editor-pic-search') {
        renderItemEditorPicList();
        return;
      }
      if (!target.dataset.itemField || !itemEditorState) return;
      const field = target.dataset.itemField;
      if (field === 'qty') {
        itemEditorState.draft.qty = target.value === '' ? null : Number(target.value);
      } else if (field === 'sphAwalUnit' || field === 'sphFinalUnit') {
        itemEditorState.draft[field] = target.value === '' ? null : Number(target.value);
        itemEditorState[field === 'sphAwalUnit' ? 'clearAwal' : 'clearFinal'] = false;
      } else {
        itemEditorState.draft[field] = target.value;
      }
      itemEditorState.dirty = true;
      if (field === 'product') {
        const title = document.getElementById('pw-item-editor-title');
        if (title) title.textContent = target.value.trim() || 'Item tanpa nama';
      }
      updateItemEditorTotals();
    });

    overlay.addEventListener('click', async event => {
      const closeButton = event.target.closest('[data-item-editor-close]');
      if (closeButton) {
        event.preventDefault();
        closeProjectItemEditor();
        return;
      }
      if (event.target === overlay) {
        closeProjectItemEditor();
        return;
      }
      const picButton = event.target.closest('[data-item-pic-select]');
      if (picButton && itemEditorState) {
        event.preventDefault();
        const name = picButton.getAttribute('data-item-pic-select');
        const list = itemEditorState.draft.picIds || (itemEditorState.draft.picIds = []);
        const index = list.indexOf(name);
        if (index >= 0) list.splice(index, 1);
        else list.push(name);
        itemEditorState.dirty = true;
        renderItemEditorPicList();
        return;
      }
      const clearButton = event.target.closest('[data-item-clear-price]');
      if (clearButton && itemEditorState) {
        const kind = clearButton.dataset.itemClearPrice;
        const field = kind === 'Awal' ? 'sphAwalUnit' : 'sphFinalUnit';
        itemEditorState.draft[field] = null;
        itemEditorState.draft[kind === 'Awal' ? 'sphAwal' : 'sphFinal'] = null;
        itemEditorState[kind === 'Awal' ? 'clearAwal' : 'clearFinal'] = true;
        const input = overlay.querySelector("[data-item-field='" + field + "']");
        if (input) input.value = '';
        itemEditorState.dirty = true;
        updateItemEditorTotals();
        return;
      }
      const saveButton = event.target.closest('[data-item-editor-save]');
      if (saveButton) {
        event.preventDefault();
        await saveProjectItemEditor();
        return;
      }
      const deleteButton = event.target.closest('[data-item-editor-delete]');
      if (deleteButton) {
        event.preventDefault();
        await deleteProjectItemFromEditor();
      }
    });

    overlay.addEventListener('keydown', event => {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeProjectItemEditor();
      }
    });
  }

  function validateProjectItemDraft(state) {
    const draft = state.draft;
    if (!String(draft.product || '').trim()) return 'Nama produk / service wajib diisi.';
    if (draft.qty == null || !Number.isFinite(Number(draft.qty)) || Number(draft.qty) < 0) return 'Qty harus angka nol atau lebih.';
    try {
      if (state.projectSphMode === 'item') {
        resolveItemPriceState(draft.sphAwalUnit, draft.qty, draft.sphAwal, state.clearAwal);
        resolveItemPriceState(draft.sphFinalUnit, draft.qty, draft.sphFinal, state.clearFinal);
      }
    } catch (error) {
      return error.message;
    }
    return '';
  }

  async function saveProjectItemEditor() {
    const state = itemEditorState;
    if (!state || state.saving) return;
    const validation = validateProjectItemDraft(state);
    if (validation) return setItemEditorError(validation);
    if (!state.dirty) return closeProjectItemEditor(true);

    const projectIndex = projects.findIndex(item => String(item.id) === String(state.projectId));
    if (projectIndex < 0) return setItemEditorError('Project tidak ditemukan. Muat ulang halaman.');
    const before = cloneWorkspaceValue(projects[projectIndex]);
    const target = findProjectItem(projects[projectIndex], state);
    if (!target) return setItemEditorError('Item tidak ditemukan. Tutup editor dan buka kembali item tersebut.');

    const next = { ...target.item };
    Object.assign(next, {
      product: String(state.draft.product || '').trim(),
      qty: Number(state.draft.qty),
      uom: String(state.draft.uom || '').trim(),
      vendor: String(state.draft.vendor || '').trim(),
      notes: String(state.draft.notes || '').trim(),
      picIds: Array.isArray(state.draft.picIds) ? [...state.draft.picIds] : []
    });

    if (state.projectSphMode === 'item') {
      const awal = resolveItemPriceState(state.draft.sphAwalUnit, next.qty, target.item.sphAwal, state.clearAwal);
      const final = resolveItemPriceState(state.draft.sphFinalUnit, next.qty, target.item.sphFinal, state.clearFinal);
      next.sphAwalUnit = awal.unit;
      next.sphAwal = awal.total;
      next.sphFinalUnit = final.unit;
      next.sphFinal = final.total;
    }

    projects[projectIndex].sows[target.si].boqs[target.bi].items[target.ii] = next;
    state.saving = true;
    const save = document.querySelector('[data-item-editor-save]');
    if (save) { save.disabled = true; save.textContent = 'Menyimpan…'; }
    setItemEditorError('Menyimpan perubahan item…');

    const saved = await saveAll();
    state.saving = false;
    if (!saved) {
      projects[projectIndex] = before;
      render();
      const retryButton = document.querySelector('[data-item-editor-save]');
      if (retryButton) { retryButton.disabled = true; retryButton.textContent = 'Tidak dapat menyimpan'; }
      setItemEditorError('Belum tersimpan. Draft tetap disimpan di editor ini, tetapi koneksi atau versi data perlu diperiksa sebelum mencoba lagi.');
      return;
    }

    closeProjectItemEditor(true);
    render();
  }

  async function deleteProjectItemFromEditor() {
    const state = itemEditorState;
    if (!state || state.saving) return;
    const projectIndex = projects.findIndex(item => String(item.id) === String(state.projectId));
    if (projectIndex < 0) return setItemEditorError('Project tidak ditemukan.');
    const target = findProjectItem(projects[projectIndex], state);
    if (!target) return setItemEditorError('Item tidak ditemukan.');
    if (!window.confirm("Hapus item '" + (target.item.product || 'tanpa nama') + "' dari BoQ ini? Tindakan ini akan disimpan ke project.")) return;

    const before = cloneWorkspaceValue(projects[projectIndex]);
    projects[projectIndex].sows[target.si].boqs[target.bi].items.splice(target.ii, 1);
    state.saving = true;
    const saved = await saveAll();
    state.saving = false;
    if (!saved) {
      projects[projectIndex] = before;
      render();
      setItemEditorError('Penghapusan belum tersimpan. Tidak ada item yang dihapus dari data server. Editor tetap terbuka.');
      return;
    }
    closeProjectItemEditor(true);
    render();
  }

  document.addEventListener('click', event => {
    const editProject = event.target && event.target.closest
      ? event.target.closest('[data-project-edit-open]')
      : null;
    if (editProject) {
      event.preventDefault();
      event.stopPropagation();
      const projectId = String(editProject.getAttribute('data-project-edit-open') || '');
      const project = projects.find(item => String(item.id) === projectId);
      if (project) openProjectModal(project.id);
      else alert('Project tidak ditemukan. Muat ulang halaman lalu coba lagi.');
      return;
    }

    const editItem = event.target && event.target.closest
      ? event.target.closest('[data-project-item-edit]')
      : null;
    if (editItem) {
      event.preventDefault();
      event.stopPropagation();
      openProjectItemEditor(
        editItem.getAttribute('data-project-id'),
        Number(editItem.getAttribute('data-sow-index')),
        Number(editItem.getAttribute('data-boq-index')),
        Number(editItem.getAttribute('data-item-index')),
        editItem.getAttribute('data-item-id') || ''
      );
    }
  }, true);

  function openProjectItemEditor(projectId, si, bi, ii, itemId) {
    const project = projects.find(item => String(item.id) === String(projectId));
    if (!project) return alert('Project tidak ditemukan.');
    const state = { projectId: String(projectId), si, bi, ii, itemId: String(itemId || ''), projectSphMode: project.sphMode };
    const target = findProjectItem(project, state);
    if (!target) return alert('Item tidak ditemukan. Muat ulang Project Detail.');
    state.si = target.si;
    state.bi = target.bi;
    state.ii = target.ii;
    state.itemId = String(target.item.id || '');
    state.draft = cloneWorkspaceValue(target.item);
    if (state.draft.qty == null) state.draft.qty = 1;
    if (!Array.isArray(state.draft.picIds)) state.draft.picIds = [];
    state.dirty = false;
    state.saving = false;
    state.clearAwal = false;
    state.clearFinal = false;
    itemEditorState = state;
    renderProjectItemEditor();
  }

  // Protect legacy SPH totals in the full Project editor as well.
  window.syncModalData = function () {
    if (!modal || modal.type !== 'project') return baseSyncModalData();
    const previous = new Map();
    (modal.data.sows || []).forEach((sow, si) => (sow.boqs || []).forEach((boq, bi) =>
      (boq.items || []).forEach((item, ii) => previous.set(si + ':' + bi + ':' + ii, {
        awal: item.sphAwal, final: item.sphFinal
      }))
    ));
    baseSyncModalData();
    document.querySelectorAll('.it-awal-unit, .it-final-unit').forEach(input => {
      if (String(input.value || '').trim() !== '') return;
      const [si, bi, ii] = input.dataset.path.split(':').map(Number);
      const old = previous.get(si + ':' + bi + ':' + ii);
      const item = modal.data.sows[si] && modal.data.sows[si].boqs[bi] && modal.data.sows[si].boqs[bi].items[ii];
      if (!old || !item) return;
      if (input.classList.contains('it-awal-unit') && old.awal != null) item.sphAwal = old.awal;
      if (input.classList.contains('it-final-unit') && old.final != null) item.sphFinal = old.final;
    });
  };

  // Projects form progressive disclosure and save safety.

  function formDisclosure(className, token, title, meta, open) {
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
    details.append(summary);
    return details;
  }

  // Move an existing form section only after its wrapper has been inserted
  // at the original position. Moving it first makes insertBefore throw NotFoundError.
  function wrapDisclosureNode(parent, content, disclosure) {
    parent.insertBefore(disclosure, content);
    disclosure.append(content);
    return disclosure;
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
      const sowOpen = pending ? pending.si === si : si === 0;

      boqBlocks.forEach((boq, bi) => {
        const boqName = boq.querySelector('.boq-name')?.value.trim() || 'BoQ belum dinamai';
        boq.querySelector('.boq-number')?.remove();
        const itemBlocks = Array.from(boq.children).filter(node => node.classList && node.classList.contains('item-block'));
        const shouldOpenSowFirstBoq = pending && pending.type === 'sow' && pending.si === si && bi === 0;
        const boqOpen = pending
          ? (pending.si === si && pending.bi === bi) || shouldOpenSowFirstBoq
          : si === 0 && bi === 0;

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

          const awalInput = item.querySelector('.it-awal-unit');
          const finalInput = item.querySelector('.it-final-unit');
          if (awalInput && modal && modal.data && modal.data.sows[si]?.boqs[bi]?.items[ii]) {
            const sourceItem = modal.data.sows[si].boqs[bi].items[ii];
            if (sourceItem.sphAwalUnit == null && sourceItem.sphAwal != null) {
              const field = awalInput.closest('.field');
              if (field && !field.querySelector('.pw-legacy-price-note')) {
                const note = document.createElement('small');
                note.className = 'pw-legacy-price-note';
                note.textContent = 'Total tersimpan dari data lama. Dibiarkan kosong = nilai tetap dipertahankan.';
                field.appendChild(note);
              }
            }
            if (finalInput && sourceItem.sphFinalUnit == null && sourceItem.sphFinal != null) {
              const field = finalInput.closest('.field');
              if (field && !field.querySelector('.pw-legacy-price-note')) {
                const note = document.createElement('small');
                note.className = 'pw-legacy-price-note';
                note.textContent = 'Total tersimpan dari data lama. Dibiarkan kosong = nilai tetap dipertahankan.';
                field.appendChild(note);
              }
            }
          }

          const itemDetails = formDisclosure('pw-form-item', 'Item ' + (ii + 1), product, meta, itemOpen);
          wrapDisclosureNode(boq, item, itemDetails);
        });

        const boqDetails = formDisclosure(
          'pw-form-boq',
          'B' + (bi + 1),
          boqName,
          itemBlocks.length + ' item',
          Boolean(boqOpen)
        );
        wrapDisclosureNode(sow, boq, boqDetails);
      });

      const sowDetails = formDisclosure(
        'pw-form-sow',
        'S' + (si + 1),
        sowName,
        boqBlocks.length + ' BoQ · ' + sowItemCount + ' item',
        Boolean(sowOpen)
      );
      wrapDisclosureNode(itemContainer, sow, sowDetails);
    });
  }

  window.projectModalHtml = function (project, isNew) {
    if (modal && modal.type === 'project' && modal.data !== trackedProjectModalData) {
      trackedProjectModalData = modal.data;
      projectFormDirty = false;
      projectFormSaving = false;
      projectModalInitialRequired = {
        name: String(project.name || ''),
        requestorName: String(project.requestorName || ''),
        requestorDept: String(project.requestorDept || '')
      };
      projectModalInitialSows = cloneWorkspaceValue(Array.isArray(project.sows) ? project.sows : []);
    }
    const template = document.createElement('template');
    template.innerHTML = baseProjectModalHtml(project, isNew).trim();
    const overlay = template.content.querySelector('#ov');
    const modalElement = template.content.querySelector('.project-modal');
    if (overlay) overlay.classList.add('pw-project-overlay');
    if (modalElement) {
      const heading = modalElement.querySelector('.modal-hd h3');
      if (heading) heading.id = 'pw-project-modal-title';
      modalElement.setAttribute('role', 'dialog');
      modalElement.setAttribute('aria-modal', 'true');
      modalElement.setAttribute('aria-labelledby', 'pw-project-modal-title');
      modalElement.setAttribute('tabindex', '-1');
      applyProjectFormDisclosures(modalElement);
      const saveButton = modalElement.querySelector('#m-save');
      if (saveButton && projectFormSaving) {
        saveButton.disabled = true;
        saveButton.textContent = 'Menyimpan…';
      }
    }
    pendingFormDisclosure = null;
    return template.innerHTML;
  };

  window.wireModalEvents = function () {
    const remember = (element, resolver) => {
      if (!element) return;
      element.addEventListener('click', () => {
        if (modal && modal.type === 'project') {
          pendingFormDisclosure = resolver();
          projectFormDirty = true;
        }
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

    document.querySelectorAll('[data-pic]').forEach(button => {
      remember(button, () => {
        const [si, bi, ii] = button.dataset.pic.split(':').slice(0, 3).map(Number);
        return { type: 'item', si, bi, ii };
      });
    });

    document.querySelectorAll('[data-del-item]').forEach(button => {
      button.addEventListener('click', event => {
        const [si, bi, ii] = button.dataset.delItem.split(':').map(Number);
        const current = modal && modal.data.sows[si]?.boqs[bi]?.items[ii];
        if (!current || !window.confirm("Hapus item '" + (current.product || 'tanpa nama') + "'?")) {
          event.preventDefault();
          event.stopImmediatePropagation();
          return;
        }
        const count = modal.data.sows[si].boqs[bi].items.length;
        pendingFormDisclosure = count > 1
          ? { type: 'item', si, bi, ii: ii > 0 ? ii - 1 : 0 }
          : { type: 'boq', si, bi };
        projectFormDirty = true;
      }, true);
    });

    document.querySelectorAll('[data-del-boq]').forEach(button => {
      button.addEventListener('click', event => {
        const [si, bi] = button.dataset.delBoq.split(':').map(Number);
        const current = modal && modal.data.sows[si]?.boqs[bi];
        if (!current || !window.confirm("Hapus BoQ '" + (current.name || 'tanpa nama') + "' beserta seluruh item di dalamnya?")) {
          event.preventDefault();
          event.stopImmediatePropagation();
          return;
        }
        const boqCount = modal.data.sows[si].boqs.length;
        pendingFormDisclosure = boqCount > 1
          ? { type: 'boq', si, bi: bi > 0 ? bi - 1 : 0 }
          : { type: 'sow', si };
        projectFormDirty = true;
      }, true);
    });

    document.querySelectorAll('[data-del-sow]').forEach(button => {
      button.addEventListener('click', event => {
        const si = Number(button.dataset.delSow);
        const current = modal && modal.data.sows[si];
        if (!current || !window.confirm("Hapus SoW '" + (current.name || 'tanpa nama') + "' beserta seluruh BoQ dan item di dalamnya?")) {
          event.preventDefault();
          event.stopImmediatePropagation();
          return;
        }
        pendingFormDisclosure = { type: 'sow', si: Math.max(0, si - 1) };
        projectFormDirty = true;
      }, true);
    });

    baseWireModalEvents();

    if (modal && modal.type === 'project') {
      const dialog = document.querySelector('.pw-project-overlay .project-modal');
      if (dialog) {
        dialog.addEventListener('input', event => {
          const target = event.target;
          const id = target && target.id;
          if (target && target.matches && target.matches(
            '.sow-name, .boq-name, .it-product, .it-qty, .it-uom, .it-vendor, .it-notes, .it-awal-unit, .it-final-unit'
          )) clearProjectScopeError();
          if (['m-name', 'm-req-name', 'm-req-dept'].includes(id) && String(target.value || '').trim()) {
            clearProjectFieldError(id);
          }
        });
        dialog.addEventListener('keydown', event => {
          if (event.key === 'Escape') {
            event.preventDefault();
            const cancel = document.getElementById('m-cancel') || document.getElementById('m-close');
            if (cancel) cancel.click();
            return;
          }
          if (event.key !== 'Tab') return;
          const focusable = Array.from(dialog.querySelectorAll(
            "a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex='-1'])"
          )).filter(element => !element.hidden && element.getAttribute('aria-hidden') !== 'true' && element.getClientRects().length > 0);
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
        const initialFocus = dialog.querySelector('#m-name') || dialog;
        window.requestAnimationFrame(() => {
          if (dialog.isConnected && initialFocus && typeof initialFocus.focus === 'function') initialFocus.focus();
        });
      }
      const canDiscard = () => !projectFormDirty ||
        window.confirm('Ada perubahan Project yang belum disimpan. Tutup tanpa menyimpan?');
      const wrapClose = (element, shouldClose) => {
        if (!element || typeof element.onclick !== 'function') return;
        const original = element.onclick;
        element.onclick = function (event) {
          if (!shouldClose(event) || projectFormSaving) return;
          if (!canDiscard()) {
            event.preventDefault();
            return;
          }
          projectFormDirty = false;
          trackedProjectModalData = null;
          projectModalInitialRequired = null;
          projectModalInitialSows = [];
          const result = original.call(this, event);
          restoreProjectModalFocus();
          return result;
        };
      };
      wrapClose(document.getElementById('m-close'), () => true);
      wrapClose(document.getElementById('m-cancel'), () => true);
      wrapClose(document.getElementById('ov'), event => event.target === event.currentTarget);

      const saveButton = document.getElementById('m-save');
      if (saveButton) {
        saveButton.onclick = async event => {
          event.preventDefault();
          if (projectFormSaving || !modal || modal.type !== 'project') return;
          syncModalData();
          const data = modal.data;
          const fieldError = projectRequiredFieldError(data, Boolean(modal.isNew), projectModalInitialRequired);
          if (fieldError) {
            showProjectFieldError(fieldError);
            return;
          }
          ['m-name', 'm-req-name', 'm-req-dept'].forEach(clearProjectFieldError);

          const scopeResult = normalizeProjectScopeForSave(data, Boolean(modal.isNew), projectModalInitialSows);
          if (scopeResult.error) {
            showProjectScopeError(scopeResult.error);
            return;
          }
          clearProjectScopeError();
          data.sows = scopeResult.sows;
          const index = projects.findIndex(project => String(project.id) === String(data.id));
          const previous = index >= 0 ? projects[index] : null;
          if (index >= 0) projects[index] = data;
          else projects.push(data);

          projectFormSaving = true;
          saveButton.disabled = true;
          saveButton.textContent = 'Menyimpan…';
          const saved = await saveAll();
          projectFormSaving = false;

          if (!saved) {
            if (index >= 0) projects[index] = previous;
            else projects = projects.filter(project => String(project.id) !== String(data.id));
            render();
            return;
          }

          const projectId = data.id;
          const root = document.getElementById('modal-root');
          if (root) root.innerHTML = '';
          modal = null;
          projectFormDirty = false;
          trackedProjectModalData = null;
          projectModalInitialRequired = null;
          projectModalInitialSows = [];
          render();
          restoreProjectModalFocus();
          if (projectId && String(openProjectId) === String(projectId)) {
            workflowCache.delete(String(projectId));
            loadProjectWorkflow(projectId);
          }
        };
      }
    }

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
        if (typeof activeTab !== 'undefined' && activeTab === 'projects' && !modal) render();
        return true;
      })
      .catch(error => {
        workflowQueueError = error.message || 'Gagal memuat ringkasan follow-up.';
        workflowQueueLoaded = false;
        if (typeof activeTab !== 'undefined' && activeTab === 'projects' && !modal) render();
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
            "<th>Item</th><th>Qty</th><th>UoM</th><th>Vendor</th><th>SPH Awal</th><th>SPH Final</th><th>Efficiency</th><th>PIC</th><th>Aksi</th>" +
            "</tr></thead><tbody>";
          items.forEach((item, itemIndex) => {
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
              (itemPics || '—') + "</td><td><button type='button' class='pw-edit-item-btn' data-project-item-edit data-project-id='" + id +
              "' data-sow-index='" + sowIndex + "' data-boq-index='" + boqIndex + "' data-item-index='" + itemIndex +
              "' data-item-id='" + escAttr(item.id || '') + "'>Edit Item</button></td></tr>";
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
        if (searchRenderTimer) window.clearTimeout(searchRenderTimer);
        searchRenderTimer = window.setTimeout(() => {
          const current = document.getElementById('project-search');
          // A pending search render must not rebuild another tab or an open modal,
          // otherwise it can discard a draft created during the debounce window.
          if (!current || (typeof activeTab !== 'undefined' && activeTab !== 'projects') || modal) {
            searchRenderTimer = null;
            return;
          }
          const selection = current.selectionStart;
          render();
          const refreshed = document.getElementById('project-search');
          if (refreshed) {
            refreshed.focus();
            if (typeof refreshed.setSelectionRange === 'function') refreshed.setSelectionRange(selection, selection);
          }
          searchRenderTimer = null;
        }, 180);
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