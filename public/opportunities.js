(() => {
  const root = document.querySelector('[data-opportunity-board]');
  const list = root.querySelector('[data-opportunity-list]');
  const empty = root.querySelector('[data-empty]');
  const notice = root.querySelector('[data-board-notice]');
  const search = root.querySelector('[data-search]');
  const category = root.querySelector('[data-category]');
  const liveState = root.querySelector('[data-live-state]');
  let opportunities = [];
  let refreshTimer;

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
    if (!response.ok) throw new Error(result.error || 'The request could not be completed.');
    return result;
  }

  function dateLabel(value) {
    if (!value) return 'Rolling deadline';
    const date = new Date(`${value}T00:00:00`);
    return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  }

  function isExpired(deadline) {
    return Boolean(deadline && deadline < new Date().toISOString().slice(0, 10));
  }

  function render() {
    const term = search.value.trim().toLowerCase();
    const selectedCategory = category.value;
    const visible = opportunities.filter((opportunity) => {
      const text = `${opportunity.title} ${opportunity.organization} ${opportunity.country} ${opportunity.category} ${opportunity.description}`.toLowerCase();
      return (!term || text.includes(term)) && (!selectedCategory || opportunity.category === selectedCategory);
    });
    root.querySelector('[data-opportunity-total]').textContent = String(opportunities.length);
    list.innerHTML = visible.map((opportunity) => {
      const expired = isExpired(opportunity.deadline);
      const application = opportunity.application;
      const isAdmin = document.body.dataset.role === 'admin';
      return `<article class="public-opportunity-card">
        <div class="public-opportunity-top"><span class="public-opportunity-type">${escapeHtml(opportunity.opportunity_type)}</span><span class="public-opportunity-category">${escapeHtml(opportunity.category)}</span></div>
        <h2>${escapeHtml(opportunity.title)}</h2>
        <p class="public-opportunity-org">${escapeHtml(opportunity.organization)} <span>·</span> ${escapeHtml(opportunity.country)}</p>
        <p class="public-opportunity-description">${escapeHtml(opportunity.description)}</p>
        <div class="public-opportunity-meta">
          <div><span>Funding range</span><strong>${escapeHtml(opportunity.budget_range || 'Not specified')}</strong></div>
          <div><span>Deadline</span><strong class="${expired ? 'is-expired' : ''}">${escapeHtml(dateLabel(opportunity.deadline))}</strong></div>
        </div>
        ${application ? `<div class="public-application-state"><span class="application-check">✓</span><span><strong>Application submitted</strong><small>Status: ${escapeHtml(application.status)}</small></span></div>`
          : isAdmin ? '<p class="public-application-help">Sign in as a community member to submit an application.</p>'
            : expired ? '<button class="button button-outline" type="button" disabled>Deadline passed</button>'
              : `<button class="button button-primary" type="button" data-open-application="${escapeHtml(opportunity.id)}">Apply to this offer <span aria-hidden="true">→</span></button>
                <form class="public-application-form" data-application-form="${escapeHtml(opportunity.id)}" hidden>
                  <label>Your message<textarea name="message" rows="4" maxlength="2000" placeholder="Briefly explain your interest and fit."></textarea></label>
                  <p class="application-form-notice" data-application-notice hidden></p>
                  <button class="button button-primary" type="submit">Submit application</button>
                </form>`}
      </article>`;
    }).join('');
    empty.hidden = visible.length > 0;
  }

  async function loadOpportunities() {
    const result = await api('/api/opportunities', { cache: 'no-store' });
    opportunities = result.opportunities || [];
    render();
  }

  function isWritingApplication() {
    const active = document.activeElement;
    return active?.tagName === 'TEXTAREA' && active.closest('[data-application-form]');
  }

  async function refresh(showError = false) {
    try {
      await loadOpportunities();
    } catch (error) {
      if (showError) {
        notice.textContent = error.message;
        notice.hidden = false;
      } else {
        console.warn('Opportunity board refresh failed:', error.message);
      }
    }
  }

  root.addEventListener('click', (event) => {
    const button = event.target.closest('[data-open-application]');
    if (!button) return;
    const form = root.querySelector(`[data-application-form="${CSS.escape(button.dataset.openApplication)}"]`);
    form.hidden = !form.hidden;
    if (!form.hidden) form.querySelector('textarea').focus();
  });

  root.addEventListener('submit', async (event) => {
    const form = event.target.closest('[data-application-form]');
    if (!form) return;
    event.preventDefault();
    const button = form.querySelector('button[type="submit"]');
    const formNotice = form.querySelector('[data-application-notice]');
    button.disabled = true;
    formNotice.hidden = true;
    try {
      await api(`/api/opportunities/${encodeURIComponent(form.dataset.applicationForm)}/applications`, {
        method: 'POST',
        body: Object.fromEntries(new FormData(form).entries())
      });
      notice.textContent = 'Your application has been submitted.';
      notice.hidden = false;
      await loadOpportunities();
    } catch (error) {
      formNotice.textContent = error.message;
      formNotice.hidden = false;
    } finally {
      button.disabled = false;
    }
  });

  search.addEventListener('input', render);
  category.addEventListener('change', render);

  const liveSource = new EventSource('/api/live/events');
  liveSource.addEventListener('live-connection', (event) => {
    const connected = Boolean(JSON.parse(event.data).connected);
    liveState.classList.toggle('is-connected', connected);
    liveState.innerHTML = `<i></i>${connected ? 'Live updates active' : 'Polling for updates'}`;
  });
  liveSource.addEventListener('live-update', (event) => {
    if (JSON.parse(event.data).resource === 'sponsors' && !isWritingApplication()) {
      window.clearTimeout(refreshTimer);
      refreshTimer = window.setTimeout(() => refresh(), 250);
    }
  });
  liveSource.onerror = () => {
    liveState.classList.remove('is-connected');
    liveState.innerHTML = '<i></i>Polling for updates';
  };
  const pollingTimer = window.setInterval(() => {
    if (!document.hidden && !isWritingApplication()) refresh();
  }, 15000);
  window.addEventListener('pagehide', () => {
    window.clearInterval(pollingTimer);
    window.clearTimeout(refreshTimer);
    liveSource.close();
  }, { once: true });

  const logout = document.querySelector('[data-logout]');
  logout.addEventListener('click', async () => {
    logout.disabled = true;
    try {
      await api('/api/auth/logout', { method: 'POST' });
      window.location.assign('/login');
    } catch (error) {
      notice.textContent = error.message;
      notice.hidden = false;
      logout.disabled = false;
    }
  });

  refresh(true);
})();
