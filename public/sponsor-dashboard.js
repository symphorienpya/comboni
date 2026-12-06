(() => {
  const root = document.querySelector('[data-sponsor-dashboard]');
  const form = root.querySelector('[data-opportunity-form]');
  const formNotice = form.querySelector('[data-form-notice]');
  const toast = document.querySelector('[data-toast]');
  const liveState = root.querySelector('[data-live-state]');
  let opportunityRows = [];
  let editingOpportunityId = '';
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
    if (!response.ok) throw new Error(result.error || 'The request could not be completed.');
    return result;
  }

  function showToast(message, isError = false) {
    toast.textContent = message;
    toast.classList.toggle('error', isError);
    toast.classList.add('visible');
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => toast.classList.remove('visible'), 3600);
  }

  function setCount(name, count) {
    const element = root.querySelector(`[data-stat="${name}"]`);
    if (element) element.textContent = String(count);
    const badge = root.querySelector(`[data-count="${name}"]`);
    if (badge) badge.textContent = String(count);
  }

  function formatDate(value) {
    if (!value) return 'Rolling deadline';
    const date = new Date(`${value}T00:00:00`);
    return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString('en', { year: 'numeric', month: 'short', day: 'numeric' });
  }

  function statusClass(status) {
    if (status === 'published' || status === 'awarded' || status === 'completed') return 'is-positive';
    if (status === 'rejected' || status === 'declined' || status === 'blocked') return 'is-negative';
    if (status === 'pending_review' || status === 'received' || status === 'reviewing' || status === 'in_progress') return 'is-waiting';
    return '';
  }

  function renderOpportunities(opportunities) {
    opportunityRows = opportunities;
    setCount('published', opportunities.filter((item) => item.status === 'published').length);
    setCount('pending', opportunities.filter((item) => item.status === 'pending_review').length);
    if (!opportunities.length) {
      root.querySelector('[data-list="opportunities"]').innerHTML = '<div class="sponsor-empty"><span>↗</span><strong>Your opportunity pipeline starts here</strong><p>Submit a funding offer and the Comboni team will review it before it is shared with members.</p></div>';
      return;
    }
    root.querySelector('[data-list="opportunities"]').innerHTML = opportunities.map((opportunity) => `
      <article class="sponsor-opportunity-row">
        <div class="sponsor-opportunity-mark">${opportunity.opportunity_type === 'Grant' ? 'G' : 'O'}</div>
        <div class="sponsor-opportunity-info">
          <div class="sponsor-title-line"><strong>${escapeHtml(opportunity.title)}</strong><span class="sponsor-status ${statusClass(opportunity.status)}">${escapeHtml(opportunity.status.replace('_', ' '))}</span></div>
          <p>${escapeHtml(opportunity.country)} <span>·</span> ${escapeHtml(opportunity.category)} <span>·</span> ${escapeHtml(opportunity.opportunity_type)}</p>
          <small>${opportunity.budget_range ? `${escapeHtml(opportunity.budget_range)} · ` : ''}${opportunity.application_count || 0} applicants <span>·</span> Deadline ${escapeHtml(formatDate(opportunity.deadline))}</small>
          ${opportunity.admin_note && opportunity.status === 'rejected' ? `<div class="sponsor-review-note"><strong>Administrator feedback</strong><p>${escapeHtml(opportunity.admin_note)}</p></div>` : ''}
        </div>
        ${['pending_review', 'rejected'].includes(opportunity.status) ? `<button class="sponsor-edit-button" type="button" data-edit-opportunity="${escapeHtml(opportunity.id)}">Edit <span aria-hidden="true">↗</span></button>` : ''}
      </article>`).join('');
  }

  function renderApplications(applications, opportunities) {
    const container = root.querySelector('[data-list="applications"]');
    setCount('applications', applications.length);
    if (!applications.length) {
      container.innerHTML = '<div class="sponsor-empty"><span>◎</span><strong>No applications yet</strong><p>Applicants will appear here after one of your offers is approved and published.</p></div>';
      return;
    }
    const titleById = new Map(opportunities.map((item) => [item.id, item.title]));
    container.innerHTML = applications.map((application) => `
      <article class="sponsor-applicant-row">
        <div class="applicant-avatar">${escapeHtml((application.applicant_name || 'A').charAt(0).toUpperCase())}</div>
        <div class="sponsor-applicant-info">
          <div class="sponsor-title-line"><strong>${escapeHtml(application.applicant_name)}</strong><span class="sponsor-status ${statusClass(application.status)}">${escapeHtml(application.status)}</span></div>
          <p>${escapeHtml(application.applicant_country || 'Country not provided')} <span>·</span> ${escapeHtml(titleById.get(application.opportunity_id) || 'Funding opportunity')}</p>
          <small>Submitted ${escapeHtml(formatDate(application.created_at?.slice(0, 10)))}</small>
          ${application.message ? `<blockquote>${escapeHtml(application.message)}</blockquote>` : ''}
        </div>
        <label class="sponsor-review-select"><span>Update status</span><select data-application-status="${escapeHtml(application.id)}">
          ${['received', 'reviewing', 'shortlisted', 'declined', 'awarded'].map((status) => `<option value="${status}" ${status === application.status ? 'selected' : ''}>${status.replace('_', ' ')}</option>`).join('')}
        </select><button type="button" data-save-application="${escapeHtml(application.id)}">Save</button></label>
      </article>`).join('');
  }

  function formatMoney(amount, currency) {
    try {
      return new Intl.NumberFormat('en', { style: 'currency', currency, maximumFractionDigits: 2 }).format(Number(amount));
    } catch {
      return `${currency} ${Number(amount).toLocaleString('en')}`;
    }
  }

  function renderProjects(projects) {
    const container = root.querySelector('[data-list="projects"]');
    setCount('projects', projects.length);
    if (!projects.length) {
      container.innerHTML = '<div class="sponsor-empty"><span>◈</span><strong>No projects are seeking support yet</strong><p>Published projects will appear here so you can review them and record a sponsorship pledge.</p></div>';
      return;
    }
    container.innerHTML = projects.map((project) => {
      const completed = project.milestones.filter((milestone) => milestone.status === 'completed').length;
      const progress = project.milestones.length ? Math.round((completed / project.milestones.length) * 100) : 0;
      const pledgeTotals = new Map();
      project.pledges.filter((pledge) => pledge.status !== 'cancelled').forEach((pledge) => {
        pledgeTotals.set(pledge.currency, (pledgeTotals.get(pledge.currency) || 0) + Number(pledge.amount));
      });
      return `<article class="sponsor-project-card">
        <div class="sponsor-project-top"><div><span class="project-stage">${escapeHtml(project.stage)}</span><span class="project-country">${escapeHtml(project.country)}</span></div><span class="project-access">${project.is_published ? 'Open for sponsorship' : 'Private assignment'}</span></div>
        <h3>${escapeHtml(project.title)}</h3><p class="sponsor-project-description">${escapeHtml(project.description || 'Project details have not been added yet.')}</p>
        ${project.assignment?.admin_note ? `<div class="assignment-context"><span>PARTNER CONTEXT</span><p>${escapeHtml(project.assignment.admin_note)}</p></div>` : ''}
        ${Number(project.budget_usd) > 0 ? `<div class="project-pledge-summary"><span>Project funding goal</span><strong>${escapeHtml(formatMoney(project.budget_usd, 'USD'))}</strong></div>` : ''}
        <div class="project-progress-heading"><span>Milestone progress</span><strong>${completed} / ${project.milestones.length} complete</strong></div>
        <div class="project-progress"><span style="width:${progress}%"></span></div>
        <div class="project-pledge-summary"><span>Your recorded sponsorship</span><strong>${pledgeTotals.size ? [...pledgeTotals.entries()].map(([currency, total]) => formatMoney(total, currency)).map(escapeHtml).join(' · ') : 'No pledge recorded yet'}</strong></div>
        <details class="project-detail-drawer"><summary>Project milestones and funding activity</summary>
          ${project.milestones.length ? `<ul class="sponsor-milestones">${project.milestones.map((milestone) => `<li><span class="milestone-mark ${statusClass(milestone.status)}"></span><span><strong>${escapeHtml(milestone.title)}</strong><small>${escapeHtml(milestone.status.replace('_', ' '))}${milestone.due_date ? ` · Due ${escapeHtml(formatDate(milestone.due_date))}` : ''}</small></span></li>`).join('')}</ul>` : '<p class="sponsor-no-milestones">Milestones will appear here when the project team adds them.</p>'}
          ${project.pledges.length ? `<ul class="sponsor-pledges">${project.pledges.map((pledge) => `<li><span>${escapeHtml(pledge.status)} · ${escapeHtml(formatDate(pledge.created_at?.slice(0, 10)))}</span><strong>${escapeHtml(formatMoney(pledge.amount, pledge.currency))}</strong></li>`).join('')}</ul>` : ''}
        </details>
        <form class="sponsor-pledge-form" data-pledge-form>
          <input type="hidden" name="project_id" value="${escapeHtml(project.id)}">
          <label><span>Sponsorship pledge</span><input name="amount" type="number" min="0.01" max="999999999999.99" step="0.01" required placeholder="Pledge amount"></label>
          <label><span>Currency</span><select name="currency"><option>USD</option><option>EUR</option><option>GBP</option><option>CAD</option><option>AUD</option></select></label>
          <button type="submit">Record pledge</button>
          <small class="sponsor-pledge-disclaimer">Pledges are tracking records only. The platform does not process payments.</small>
        </form>
      </article>`;
    }).join('');
  }

  function renderAnalytics(data) {
    const opportunities = data.opportunities || [];
    const applications = data.applications || [];
    const projects = data.projects || [];
    const milestones = projects.flatMap((project) => project.milestones || []);
    const publishedOffers = opportunities.filter((item) => item.status === 'published').length;
    const reviewedApplications = applications.filter((item) =>
      ['reviewing', 'shortlisted', 'declined', 'awarded'].includes(item.status)).length;
    const completedMilestones = milestones.filter((item) => item.status === 'completed').length;
    const metrics = [
      {
        name: 'offers',
        current: publishedOffers,
        total: opportunities.length,
        caption: 'of submitted offers are published'
      },
      {
        name: 'applications',
        current: reviewedApplications,
        total: applications.length,
        caption: 'of applications have a review status'
      },
      {
        name: 'milestones',
        current: completedMilestones,
        total: milestones.length,
        caption: 'of project milestones are complete'
      }
    ];

    metrics.forEach(({ name, current, total, caption }) => {
      const percentage = total ? Math.min(100, Math.round((current / total) * 100)) : 0;
      const value = root.querySelector(`[data-analytics-value="${name}"]`);
      const progress = root.querySelector(`[data-analytics-progress="${name}"]`);
      const captionElement = root.querySelector(`[data-analytics-caption="${name}"]`);
      value.textContent = `${current} / ${total}`;
      progress.setAttribute('aria-valuenow', String(percentage));
      progress.setAttribute('aria-valuetext', `${current} of ${total}`);
      progress.firstElementChild.style.width = `${percentage}%`;
      captionElement.textContent = total
        ? `${percentage}% ${caption}`
        : 'No activity to measure yet';
    });

    root.querySelector('[data-analytics-updated]').textContent =
      `Updated ${new Date().toLocaleTimeString('en', { hour: 'numeric', minute: '2-digit' })}`;
  }

  function renderDashboard(data) {
    renderOpportunities(data.opportunities || []);
    renderApplications(data.applications || [], data.opportunities || []);
    renderProjects(data.projects || []);
    renderAnalytics(data);
  }

  function isEditing() {
    const active = document.activeElement;
    return root.contains(active) && ['INPUT', 'SELECT', 'TEXTAREA'].includes(active.tagName);
  }

  async function refreshDashboard(showErrors = false) {
    try {
      const data = await api('/api/sponsor/dashboard', { cache: 'no-store' });
      renderDashboard(data);
    } catch (error) {
      if (showErrors) showToast(error.message, true);
      else console.warn('Sponsor dashboard refresh failed:', error.message);
    }
  }

  function resetOpportunityForm() {
    editingOpportunityId = '';
    form.reset();
    form.querySelector('[data-form-notice]').hidden = true;
    root.querySelector('[data-form-title]').textContent = 'Submit opportunity';
    form.querySelector('button[type="submit"]').innerHTML = 'Send for approval <span aria-hidden="true">→</span>';
    root.querySelector('[data-cancel-edit]').hidden = true;
  }

  root.addEventListener('click', async (event) => {
    const editButton = event.target.closest('[data-edit-opportunity]');
    const saveButton = event.target.closest('[data-save-application]');
    const cancelButton = event.target.closest('[data-cancel-edit]');
    if (cancelButton) return resetOpportunityForm();
    if (editButton) {
      const opportunity = opportunityRows.find((item) => item.id === editButton.dataset.editOpportunity);
      if (!opportunity) return;
      editingOpportunityId = opportunity.id;
      Object.entries(opportunity).forEach(([key, value]) => {
        const field = form.elements.namedItem(key);
        if (field && value != null) field.value = value;
      });
      root.querySelector('[data-form-title]').textContent = 'Edit opportunity';
      form.querySelector('button[type="submit"]').innerHTML = 'Resubmit for approval <span aria-hidden="true">→</span>';
      root.querySelector('[data-cancel-edit]').hidden = false;
      root.querySelector('#opportunity-form').scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    if (!saveButton) return;
    const select = root.querySelector(`[data-application-status="${CSS.escape(saveButton.dataset.saveApplication)}"]`);
    saveButton.disabled = true;
    try {
      await api(`/api/sponsor/opportunity-applications/${encodeURIComponent(saveButton.dataset.saveApplication)}`, {
        method: 'PATCH',
        body: { status: select.value }
      });
      showToast('Applicant status updated.');
      await refreshDashboard();
    } catch (error) {
      showToast(error.message, true);
    } finally {
      saveButton.disabled = false;
    }
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = form.querySelector('button[type="submit"]');
    button.disabled = true;
    formNotice.hidden = true;
    formNotice.classList.remove('is-error');
    try {
      const body = Object.fromEntries(new FormData(form).entries());
      const url = editingOpportunityId
        ? `/api/sponsor/opportunities/${encodeURIComponent(editingOpportunityId)}`
        : '/api/sponsor/opportunities';
      const result = await api(url, { method: editingOpportunityId ? 'PATCH' : 'POST', body });
      formNotice.textContent = result.opportunity?.status === 'pending_review'
        ? 'Submitted for administrator review. It will be visible to members only after approval.'
        : 'Opportunity saved.';
      formNotice.hidden = false;
      resetOpportunityForm();
      showToast('Opportunity submitted for review.');
      await refreshDashboard();
    } catch (error) {
      formNotice.textContent = error.message;
      formNotice.classList.add('is-error');
      formNotice.hidden = false;
    } finally {
      button.disabled = false;
    }
  });

  root.addEventListener('submit', async (event) => {
    const pledgeForm = event.target.closest('[data-pledge-form]');
    if (!pledgeForm) return;
    event.preventDefault();
    const button = pledgeForm.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      const result = await api('/api/pledges', { method: 'POST', body: Object.fromEntries(new FormData(pledgeForm).entries()) });
      showToast(`Sponsorship pledge of ${formatMoney(result.pledge.amount, result.pledge.currency)} recorded.`);
      await refreshDashboard();
    } catch (error) {
      showToast(error.message, true);
      button.disabled = false;
    }
  });

  document.querySelector('[data-logout]').addEventListener('click', async (event) => {
    event.currentTarget.disabled = true;
    try {
      await api('/api/auth/logout', { method: 'POST' });
      window.location.assign('/login');
    } catch (error) {
      showToast(error.message, true);
      event.currentTarget.disabled = false;
    }
  });

  root.querySelector('[data-today]').textContent = new Date().toLocaleDateString('en', {
    weekday: 'long', month: 'long', day: 'numeric', year: 'numeric'
  });

  const liveSource = new EventSource('/api/live/events');
  liveSource.addEventListener('live-connection', (event) => {
    const connected = Boolean(JSON.parse(event.data).connected);
    liveState.classList.toggle('is-connected', connected);
    liveState.innerHTML = `<i></i>${connected ? 'Live updates active' : 'Polling for updates'}`;
  });
  liveSource.addEventListener('live-update', (event) => {
    const { resource } = JSON.parse(event.data);
    if (['sponsors', 'projects', 'pledges'].includes(resource) && !isEditing()) {
      window.clearTimeout(refreshTimer);
      refreshTimer = window.setTimeout(() => refreshDashboard(), 250);
    }
  });
  liveSource.onerror = () => {
    liveState.classList.remove('is-connected');
    liveState.innerHTML = '<i></i>Polling for updates';
  };

  const pollingTimer = window.setInterval(() => {
    if (!document.hidden && !isEditing()) refreshDashboard();
  }, 15000);
  window.addEventListener('pagehide', () => {
    window.clearInterval(pollingTimer);
    window.clearTimeout(refreshTimer);
    liveSource.close();
  }, { once: true });

  refreshDashboard(true);
})();
