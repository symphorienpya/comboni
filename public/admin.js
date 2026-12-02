(() => {
  const config = window.ADMIN_PAGE;
  const recordForm = document.getElementById('record-form');
  const recordMessage = document.getElementById('record-message');
  const editorTitle = document.querySelector('[data-editor-title]');
  const cancelEdit = document.getElementById('cancel-edit');
  let editingId = null;
  let importPreview = null;

  async function responseJson(response) {
    const contentType = response.headers.get('content-type') || '';
    const result = contentType.includes('application/json')
      ? await response.json().catch(() => ({}))
      : {};
    if (!response.ok) {
      const message = result.error
        || `The server returned an unexpected response (HTTP ${response.status}). Check the server logs and try again.`;
      throw new Error(message);
    }
    return result;
  }

  function showMessage(element, text, isError = false) {
    element.textContent = text;
    element.classList.toggle('error', isError);
    element.hidden = false;
  }

  function recordInput() {
    const values = {};
    for (const field of config.fields) {
      const input = recordForm.elements.namedItem(field);
      if (!input) continue;
      values[field] = input.type === 'checkbox' ? input.checked : input.value;
    }
    return values;
  }

  function resetEditor() {
    recordForm.reset();
    editingId = null;
    recordForm.elements.id.readOnly = false;
    editorTitle.textContent = 'Add a funding record';
    cancelEdit.hidden = true;
    recordMessage.hidden = true;
    recordForm.elements.tags_check.value = 'Auto-filled - verify';
    recordForm.elements.status.value = 'Active';
  }

  document.getElementById('new-record').addEventListener('click', () => {
    resetEditor();
    recordForm.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  cancelEdit.addEventListener('click', resetEditor);

  recordForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    recordMessage.hidden = true;
    const saveButton = document.getElementById('save-record');
    saveButton.disabled = true;
    try {
      const response = await fetch(editingId ? `/api/admin/records/${encodeURIComponent(editingId)}` : '/api/admin/records', {
        method: editingId ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(recordInput())
      });
      const result = await responseJson(response);
      showMessage(recordMessage, editingId ? 'Record updated.' : 'Record created.');
      window.setTimeout(() => window.location.assign(`/admin#record-${encodeURIComponent(result.record.id)}`), 450);
    } catch (error) {
      showMessage(recordMessage, error.message, true);
    } finally {
      saveButton.disabled = false;
    }
  });

  document.querySelectorAll('[data-edit-record]').forEach((button) => {
    button.addEventListener('click', () => {
      const id = decodeURIComponent(button.dataset.editRecord);
      const record = config.records.find((item) => item.id === id);
      if (!record) return;
      editingId = id;
      recordForm.reset();
      config.fields.forEach((field) => {
        const input = recordForm.elements.namedItem(field);
        if (!input) return;
        if (input.type === 'checkbox') input.checked = Boolean(record[field]);
        else input.value = Array.isArray(record[field]) ? record[field].join('; ') : (record[field] ?? '');
      });
      recordForm.elements.id.readOnly = true;
      editorTitle.textContent = `Edit record ${record.id}`;
      cancelEdit.hidden = false;
      recordMessage.hidden = true;
      recordForm.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  });

  document.querySelectorAll('[data-delete-record]').forEach((button) => {
    button.addEventListener('click', async () => {
      const id = decodeURIComponent(button.dataset.deleteRecord);
      const record = config.records.find((item) => item.id === id);
      if (!record || !window.confirm(`Delete “${record.name}” (${id})?`)) return;
      button.disabled = true;
      try {
        await responseJson(await fetch(`/api/admin/records/${encodeURIComponent(id)}`, { method: 'DELETE' }));
        window.location.reload();
      } catch (error) {
        window.alert(error.message);
        button.disabled = false;
      }
    });
  });

  const recordListFilter = document.getElementById('record-list-filter');
  recordListFilter.addEventListener('change', () => {
    document.querySelectorAll('[data-record-row]').forEach((row) => {
      row.hidden = recordListFilter.value === 'verify' && row.dataset.verify !== 'true';
    });
  });

  const importForm = document.getElementById('import-form');
  const previewPanel = document.getElementById('import-preview');
  const mapContainer = document.getElementById('column-mapping');
  const importMessage = document.getElementById('import-message');
  const importPreviewButton = document.getElementById('preview-import');

  document.getElementById('preview-import').addEventListener('click', async () => {
    const file = importForm.elements.file.files[0];
    if (!file) {
      showMessage(importMessage, 'Choose a CSV or Excel file first.', true);
      previewPanel.hidden = false;
      return;
    }
    importPreviewButton.disabled = true;
    importMessage.hidden = true;
    try {
      const body = new FormData();
      body.append('file', file);
      importPreview = await responseJson(await fetch('/api/admin/records/preview', { method: 'POST', body }));
      renderPreview(importPreview);
      previewPanel.hidden = false;
    } catch (error) {
      previewPanel.hidden = false;
      showMessage(importMessage, error.message, true);
    } finally {
      importPreviewButton.disabled = false;
    }
  });

  function renderPreview(preview) {
    mapContainer.replaceChildren();
    preview.fields.forEach((field) => {
      const label = document.createElement('label');
      label.append(document.createTextNode(field));
      const select = document.createElement('select');
      select.dataset.mapField = field;
      const blank = new Option('Not mapped', '');
      select.add(blank);
      preview.headers.forEach((header) => select.add(new Option(header, header)));
      if (preview.headers.includes(field)) select.value = field;
      label.append(select);
      mapContainer.append(label);
    });
    document.getElementById('preview-count').textContent =
      `${preview.rowCount} data rows found. Previewing up to the first 10 rows.`;

    const head = document.getElementById('preview-head');
    const body = document.getElementById('preview-body');
    head.replaceChildren();
    body.replaceChildren();
    const headingRow = document.createElement('tr');
    preview.headers.forEach((header) => {
      const cell = document.createElement('th');
      cell.textContent = header || '(blank header)';
      headingRow.append(cell);
    });
    head.append(headingRow);
    preview.rows.forEach((row) => {
      const tr = document.createElement('tr');
      preview.headers.forEach((header) => {
        const cell = document.createElement('td');
        cell.textContent = String(row[header] ?? '');
        tr.append(cell);
      });
      body.append(tr);
    });
    importMessage.hidden = true;
  }

  document.getElementById('run-import').addEventListener('click', async (event) => {
    if (!importPreview) return;
    const file = importForm.elements.file.files[0];
    if (!file) {
      showMessage(importMessage, 'Choose the file you previewed before importing.', true);
      return;
    }
    const mapping = {};
    mapContainer.querySelectorAll('[data-map-field]').forEach((select) => {
      if (select.value) mapping[select.dataset.mapField] = select.value;
    });
    if (!mapping.id) {
      showMessage(importMessage, 'Map the id field to a source column.', true);
      return;
    }
    const button = event.currentTarget;
    button.disabled = true;
    importMessage.hidden = true;
    try {
      const body = new FormData();
      body.append('file', file);
      body.append('mapping', JSON.stringify(mapping));
      const result = await responseJson(await fetch('/api/admin/records/import', { method: 'POST', body }));
      showMessage(importMessage, result.message);
      window.setTimeout(() => window.location.reload(), 700);
    } catch (error) {
      showMessage(importMessage, error.message, true);
    } finally {
      button.disabled = false;
    }
  });

  const campaignForm = document.getElementById('campaign-form');
  const campaignMessage = document.getElementById('campaign-message');
  campaignForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = campaignForm.querySelector('button[type="submit"]');
    button.disabled = true;
    campaignMessage.hidden = true;
    const values = Object.fromEntries(new FormData(campaignForm).entries());
    values.is_published = campaignForm.elements.is_published.checked;
    try {
      await responseJson(await fetch('/api/admin/campaign-ads', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(values)
      }));
      showMessage(campaignMessage, 'Campaign saved. It is visible immediately when published and within its schedule.');
      window.setTimeout(() => window.location.reload(), 700);
    } catch (error) {
      showMessage(campaignMessage, error.message, true);
    } finally {
      button.disabled = false;
    }
  });

  document.querySelectorAll('[data-toggle-campaign]').forEach((button) => {
    button.addEventListener('click', async () => {
      button.disabled = true;
      try {
        await responseJson(await fetch(`/api/admin/campaign-ads/${encodeURIComponent(button.dataset.campaignId)}`, {
          method: 'PATCH', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ is_published: button.dataset.toggleCampaign === 'publish' })
        }));
        window.location.reload();
      } catch (error) { showMessage(campaignMessage, error.message, true); button.disabled = false; }
    });
  });
  document.querySelectorAll('[data-delete-campaign]').forEach((button) => {
    button.addEventListener('click', async () => {
      if (!window.confirm(`Delete campaign “${button.dataset.campaignTitle}”?`)) return;
      button.disabled = true;
      try {
        await responseJson(await fetch(`/api/admin/campaign-ads/${encodeURIComponent(button.dataset.deleteCampaign)}`, { method: 'DELETE' }));
        window.location.reload();
      } catch (error) { showMessage(campaignMessage, error.message, true); button.disabled = false; }
    });
  });

  const createMemberForm = document.getElementById('create-member-form');
  const createMemberMessage = document.getElementById('create-member-message');
  createMemberForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    createMemberMessage.hidden = true;
    const button = createMemberForm.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      const values = Object.fromEntries(new FormData(createMemberForm).entries());
      const result = await responseJson(await fetch('/api/admin/members', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(values)
      }));
      showMessage(createMemberMessage, [result.message, result.warning].filter(Boolean).join(' '), Boolean(result.warning));
      createMemberForm.reset();
      window.setTimeout(() => window.location.reload(), result.warning ? 3200 : 1200);
    } catch (error) {
      showMessage(createMemberMessage, error.message, true);
    } finally {
      button.disabled = false;
    }
  });

  const inviteForm = document.getElementById('invite-form');
  const memberMessage = document.getElementById('member-message');
  inviteForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    memberMessage.hidden = true;
    const button = inviteForm.querySelector('button');
    button.disabled = true;
    try {
      const response = await fetch('/api/admin/members/invite', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: inviteForm.elements.email.value.trim(),
          full_name: inviteForm.elements.full_name.value.trim()
        })
      });
      const result = await responseJson(response);
      showMessage(memberMessage, [result.message, result.warning].filter(Boolean).join(' '), Boolean(result.warning));
      inviteForm.reset();
      window.setTimeout(() => window.location.reload(), result.warning ? 3200 : 900);
    } catch (error) {
      showMessage(memberMessage, error.message, true);
    } finally {
      button.disabled = false;
    }
  });

  document.querySelectorAll('[data-toggle-member]').forEach((button) => {
    button.addEventListener('click', async () => {
      const id = button.dataset.memberId;
      const isActive = button.dataset.toggleMember === 'activate';
      button.disabled = true;
      memberMessage.hidden = true;
      try {
        const response = await fetch(`/api/admin/members/${encodeURIComponent(id)}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ is_active: isActive })
        });
        const result = await responseJson(response);
        if (result.warning) {
          showMessage(memberMessage, result.warning, true);
          window.setTimeout(() => window.location.reload(), 1300);
        } else {
          window.location.reload();
        }
      } catch (error) {
        showMessage(memberMessage, error.message, true);
        button.disabled = false;
      }
    });
  });

  let liveUpdatesConnected = false;
  let currentRecordVersion = null;
  const liveSource = new EventSource('/api/live/events');
  liveSource.addEventListener('live-connection', (event) => {
    liveUpdatesConnected = Boolean(JSON.parse(event.data).connected);
  });
  liveSource.addEventListener('live-update', (event) => {
    if (JSON.parse(event.data).resource === 'records') window.location.reload();
  });
  liveSource.onerror = () => { liveUpdatesConnected = false; };

  async function checkRecordVersion() {
    const response = await fetch('/api/admin/data/version', { cache: 'no-store' });
    const result = await responseJson(response);
    const version = JSON.stringify(result);
    if (currentRecordVersion !== null && version !== currentRecordVersion) {
      window.location.reload();
      return;
    }
    currentRecordVersion = version;
  }

  checkRecordVersion().catch((error) => console.error('Unable to check funding record updates:', error));
  const recordPollTimer = window.setInterval(() => {
    if (!liveUpdatesConnected && !document.hidden) {
      checkRecordVersion().catch((error) => console.error('Unable to check funding record updates:', error));
    }
  }, 15000);
  window.addEventListener('pagehide', () => {
    liveSource.close();
    window.clearInterval(recordPollTimer);
  }, { once: true });

  const logoutButton = document.getElementById('logout-button');
  logoutButton.addEventListener('click', async () => {
    logoutButton.disabled = true;
    try {
      await fetch('/api/auth/logout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}'
      });
    } finally {
      window.location.assign('/login');
    }
  });
})();
