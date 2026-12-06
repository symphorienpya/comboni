(() => {
  const config = window.DASHBOARD;
  const root = document.querySelector('[data-dashboard]');
  const toast = document.getElementById('toast');
  let refreshTimer;
  let toastTimer;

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
    if (response.status === 403 && result.error?.includes('temporary password')) {
      window.location.assign('/login?password=change');
      throw new Error(result.error);
    }
    if (!response.ok) throw new Error(result.error || 'Something went wrong. Please try again.');
    return result;
  }

  function showToast(message, isError = false) {
    toast.textContent = message;
    toast.classList.toggle('error', isError);
    toast.classList.add('visible');
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => toast.classList.remove('visible'), 3600);
  }

  function setText(selector, value) {
    const element = root.querySelector(selector);
    if (element) element.textContent = String(value);
  }

  function setList(name, html) {
    const element = root.querySelector(`[data-list="${name}"]`);
    if (element) element.innerHTML = html;
  }

  function setCount(name, count) {
    const element = root.querySelector(`[data-count="${name}"]`);
    if (element) element.textContent = String(count);
  }

  function renderApplications(applications, allowReview) {
    setCount('applications', applications.length);
    setText('[data-stat="applications"]', applications.length);
    setText('[data-stat="pending"]', applications.filter((application) => application.status === 'pending').length);
    if (!applications.length) {
      setList('applications', '<div class="dashboard-empty"><span>✳</span><strong>No applications yet</strong><p>Apply to a published project to follow its review progress.</p><a class="button button-outline" href="/projects">Explore published projects ↗</a></div>');
      return;
    }
    setList('applications', applications.map((application) => `
      <article class="dashboard-row">
        <div><strong>${escapeHtml(application.project_title || application.opportunities?.title || 'Project')}</strong>
          <small>Applied ${new Date(application.created_at).toLocaleDateString('en')}${application.message ? ` · ${escapeHtml(application.message)}` : ''}</small></div>
        <div class="review-actions"><span class="status-pill ${escapeHtml(application.status)}">${escapeHtml(application.status)}</span><span class="status-pill">${escapeHtml(application.process_status || 'received')}</span>${allowReview && application.status === 'pending' ? `<button data-review="${escapeHtml(application.id)}" data-status="approved">Approve</button><button data-review="${escapeHtml(application.id)}" data-status="denied">Deny</button>` : ''}</div>
      </article>`).join(''));
  }

  function renderOpportunities(opportunities, interests) {
    setCount('opportunities', opportunities.length);
    const visibleCount = config.role === 'admin'
      ? opportunities.filter((opportunity) => opportunity.status === 'published').length
      : opportunities.length;
    setText('[data-stat="opportunities"]', visibleCount);
    if (!opportunities.length) {
      setList('opportunities', '<div class="dashboard-empty"><span>✳</span><strong>No opportunities published</strong><p>Published opportunities will be visible to the community here.</p></div>');
      return;
    }
    setList('opportunities', opportunities.map((opportunity) => {
      const people = interests.filter((interest) => interest.opportunities?.id === opportunity.id);
      const interestNames = people.map((interest) => `${escapeHtml(interest.profiles?.full_name || 'Community member')} (${escapeHtml(interest.profiles?.country || 'Country not provided')})`).join(', ');
      const nextStatus = opportunity.status === 'published' ? 'closed' : 'published';
      return `<article class="dashboard-row">
        <div><strong>${escapeHtml(opportunity.title)}</strong><small>${escapeHtml(opportunity.country)} · ${escapeHtml(opportunity.category)} · Deadline ${escapeHtml(opportunity.deadline || 'Rolling')}</small>
          <small>${people.length} ${people.length === 1 ? 'person' : 'people'} interested${interestNames ? ` · ${interestNames}` : ''}</small></div>
        <div class="review-actions"><span class="status-pill ${opportunity.status === 'published' ? 'approved' : ''}">${escapeHtml(opportunity.status)}</span><button data-opportunity-status="${escapeHtml(opportunity.id)}" data-status="${nextStatus}">${opportunity.status === 'published' ? 'Close' : 'Publish'}</button></div>
      </article>`;
    }).join(''));
  }

  function renderInterestList(interests) {
    setCount('interests', interests.length);
    setText('[data-stat="interests"]', interests.length);
    if (!interests.length) {
      setList('interests', '<div class="dashboard-empty"><span>♡</span><strong>Explore published projects</strong><p>Find a project where your skills and experience can make a difference.</p><a class="button button-outline" href="/projects">Browse projects ↗</a></div>');
      return;
    }
    setList('interests', interests.map((interest) => `
      <article class="dashboard-row">
        <div><strong>${escapeHtml(interest.opportunities?.title || 'Opportunity')}</strong>
          <small>${escapeHtml(interest.opportunities?.country || '')} · Interest shared ${new Date(interest.created_at).toLocaleDateString('en')}</small></div>
        <a class="dashboard-row-link" href="/#opportunities">View board ↗</a>
      </article>`).join(''));
  }

  async function loadDashboard() {
    if (config.role === 'user') {
      const { applications } = await api('/api/project-board');
      renderApplications(applications, false);
      renderInterestList([]);
      return;
    }

    const [{ applications }, { opportunities }, { interests }] = await Promise.all([
      api('/api/donor/applications'),
      api('/api/donor/opportunities'),
      api('/api/donor/interests')
    ]);
    renderApplications(applications, config.role === 'admin');
    renderOpportunities(opportunities, interests);
    if (config.role === 'admin') {
      setText('[data-stat="interests"]', interests.length);
      setText('[data-stat="pending"]', applications.filter((application) => application.status === 'pending').length);
      setCount('opportunities', opportunities.length);
    } else {
      setText('[data-stat="applications"]', applications.length);
      setText('[data-stat="interests"]', interests.length);
      setCount('applications', applications.length);
    }
  }

  async function refreshDashboard(showErrors) {
    try {
      await loadDashboard();
    } catch (error) {
      if (showErrors) {
        root.querySelectorAll('.dashboard-list').forEach((list) => { list.innerHTML = ''; });
        let errorMessage = root.querySelector('[data-dashboard-error]');
        if (!errorMessage) {
          errorMessage = document.createElement('div');
          errorMessage.className = 'form-notice error';
          errorMessage.dataset.dashboardError = '';
          root.querySelector('.dashboard-heading').after(errorMessage);
        }
        errorMessage.textContent = error.message;
      } else {
        console.warn('Dashboard refresh failed:', error.message);
      }
    }
  }

  root.addEventListener('click', async (event) => {
    const reviewButton = event.target.closest('[data-review]');
    const statusButton = event.target.closest('[data-opportunity-status]');
    const button = reviewButton || statusButton;
    if (!button) return;
    button.disabled = true;
    try {
      if (reviewButton) {
        await api(`/api/applications/${encodeURIComponent(reviewButton.dataset.review)}`, {
          method: 'PATCH',
          body: { status: reviewButton.dataset.status }
        });
        showToast(`Application ${reviewButton.dataset.status}.`);
      } else {
        await api(`/api/opportunities/${encodeURIComponent(statusButton.dataset.opportunityStatus)}/status`, {
          method: 'PATCH',
          body: { status: statusButton.dataset.status }
        });
        showToast(`Opportunity ${statusButton.dataset.status}.`);
      }
      await refreshDashboard(true);
    } catch (error) {
      button.disabled = false;
      showToast(error.message, true);
    }
  });

  root.addEventListener('submit', async (event) => {
    const form = event.target.closest('form[data-form]');
    if (!form) return;
    event.preventDefault();
    const button = form.querySelector('button[type="submit"]');
    const notice = form.querySelector('[data-form-notice]');
    button.disabled = true;
    notice.hidden = true;
    notice.classList.remove('error');
    try {
      const values = Object.fromEntries(new FormData(form).entries());
      if (form.dataset.form === 'donor') {
        const result = await api('/api/admin/donors', { method: 'POST', body: values });
        const temporaryPassword = document.createElement('div');
        temporaryPassword.className = 'temporary-password';
        temporaryPassword.innerHTML = `Account created for <strong>${escapeHtml(result.donor.email)}</strong>. Share this temporary password securely. The donor must change it at first sign-in.<code>${escapeHtml(result.temporaryPassword)}</code>`;
        root.querySelector('[data-created-donors]').prepend(temporaryPassword);
        form.reset();
        return;
      }
      await api('/api/opportunities', { method: 'POST', body: values });
      form.reset();
      showToast('Opportunity published and visible to the community.');
      await refreshDashboard(true);
    } catch (error) {
      notice.textContent = error.message;
      notice.classList.add('error');
      notice.hidden = false;
    } finally {
      button.disabled = false;
    }
  });

  document.querySelector('[data-logout]').addEventListener('click', async (event) => {
    event.currentTarget.disabled = true;
    try {
      await api('/api/auth/logout', { method: 'POST' });
      window.location.assign('/');
    } catch (error) {
      event.currentTarget.disabled = false;
      showToast(error.message, true);
    }
  });

  const today = root.querySelector('[data-today]');
  today.textContent = new Date().toLocaleDateString('en', { weekday: 'long', month: 'long', day: 'numeric' });

  refreshDashboard(true).then(() => {
    root.querySelector('[data-dashboard-error]')?.remove();
    refreshTimer = window.setInterval(() => {
      if (!document.hidden) refreshDashboard(false);
    }, 15000);
  });
  window.addEventListener('pagehide', () => window.clearInterval(refreshTimer), { once: true });
})();
