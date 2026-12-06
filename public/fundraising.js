(() => {
  const config = window.FUNDRAISING_PAGE;
  const form = document.getElementById('pledge-form');
  const list = document.querySelector('[data-pledge-list]');
  const syncStatus = document.querySelector('[data-pledge-sync-status]');
  if (!config || !list) return;

  const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[character]));

  async function api(url, options = {}) {
    const response = await fetch(url, {
      ...options,
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
      body: options.body && typeof options.body !== 'string' ? JSON.stringify(options.body) : options.body
    });
    const result = await response.json().catch(() => ({}));
    if (response.status === 401) {
      window.location.assign('/login');
      throw new Error('Your session has ended. Please sign in again.');
    }
    if (!response.ok) throw new Error(result.error || `Request failed (HTTP ${response.status}).`);
    return result;
  }

  function pledgeRow(pledge) {
    const amount = Number(pledge.amount).toLocaleString('en', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const status = config.role === 'admin'
      ? `<label class="pledge-status-control"><span>Status</span><select data-pledge-status="${escapeHtml(pledge.id)}">${['pledged','confirmed','received','cancelled'].map((value) => `<option value="${value}" ${value === pledge.status ? 'selected' : ''}>${value}</option>`).join('')}</select></label>`
      : `<span class="pledge-status-badge ${escapeHtml(pledge.status)}">${escapeHtml(pledge.status)}</span>`;
    return `<article class="pledge-row" data-pledge-id="${escapeHtml(pledge.id)}">
      <div><strong>${escapeHtml(pledge.project_title)}</strong><small>${escapeHtml(pledge.donor_name)}${pledge.donor_email ? ` · ${escapeHtml(pledge.donor_email)}` : ''}</small>
      <small>Recorded ${new Date(pledge.created_at).toLocaleDateString('en')}${pledge.note ? ` · ${escapeHtml(pledge.note)}` : ''}</small></div>
      <strong>${escapeHtml(pledge.currency)} ${amount}</strong>${status}
    </article>`;
  }

  async function refresh() {
    const result = await api('/api/pledges', { cache: 'no-store' });
    const pledges = result.pledges || [];
    list.innerHTML = pledges.length
      ? pledges.map(pledgeRow).join('')
      : '<div class="platform-empty compact-empty" data-no-pledges><h3>No pledges recorded</h3><p>Your project support commitments will be listed here.</p></div>';
    if (syncStatus) syncStatus.textContent = 'Pledges are current';
  }

  if (form) {
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const button = form.querySelector('button[type="submit"]');
      const notice = form.querySelector('[data-pledge-message]');
      button.disabled = true;
      notice.hidden = true;
      try {
        const values = Object.fromEntries(new FormData(form).entries());
        await api('/api/pledges', { method: 'POST', body: values });
        form.reset();
        notice.textContent = 'Pledge recorded. No payment has been processed.';
        notice.hidden = false;
        await refresh();
      } catch (error) {
        notice.textContent = error.message;
        notice.classList.add('error');
        notice.hidden = false;
      } finally {
        button.disabled = false;
      }
    });
  }

  list.addEventListener('change', async (event) => {
    const select = event.target.closest('[data-pledge-status]');
    if (!select) return;
    select.disabled = true;
    try {
      await api(`/api/admin/pledges/${encodeURIComponent(select.dataset.pledgeStatus)}/status`, {
        method: 'PATCH',
        body: { status: select.value }
      });
      if (syncStatus) syncStatus.textContent = 'Pledge status updated';
    } catch (error) {
      if (syncStatus) syncStatus.textContent = error.message;
      await refresh();
    } finally {
      select.disabled = false;
    }
  });

  const source = new EventSource('/api/live/events');
  source.addEventListener('live-update', (event) => {
    if (JSON.parse(event.data).resource === 'pledges') refresh().catch((error) => {
      if (syncStatus) syncStatus.textContent = error.message;
    });
  });
  source.onerror = () => {
    if (syncStatus) syncStatus.textContent = 'Reconnecting; automatic refresh is active';
  };
  const timer = window.setInterval(() => {
    if (!document.hidden) refresh().catch((error) => {
      if (syncStatus) syncStatus.textContent = error.message;
    });
  }, 20000);
  list.addEventListener('click', (event) => {
    if (event.target.closest('[data-pledge-status]')) event.stopPropagation();
  });
  window.addEventListener('pagehide', () => {
    source.close();
    window.clearInterval(timer);
  }, { once: true });
})();
