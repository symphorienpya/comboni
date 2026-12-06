(() => {
  const config = window.PROJECT_PAGE;
  const projectList = document.querySelector('[data-project-list]');
  const applicationList = document.querySelector('[data-application-list]');
  const memberApplications = document.querySelector('[data-member-applications]');
  const syncStatus = document.querySelector('[data-project-sync-status]');
  const milestoneList = document.querySelector('[data-project-milestones]');
  const toast = document.getElementById('toast');
  if (!config || !projectList) return;

  const statusOptions = ['pending', 'approved', 'denied'];
  const processOptions = ['received', 'reviewing', 'interview', 'offer', 'completed'];
  let toastTimer;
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
    if (response.status === 403 && result.error?.includes('temporary password')) {
      window.location.assign('/login?password=change');
      throw new Error(result.error);
    }
    if (!response.ok) throw new Error(result.error || `The request failed (HTTP ${response.status}).`);
    return result;
  }

  function showToast(message, isError = false) {
    toast.textContent = message;
    toast.classList.toggle('error', isError);
    toast.classList.add('visible');
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => toast.classList.remove('visible'), 3800);
  }

  function projectCard(project) {
    const application = project.application;
    const owner = project.created_by === config.userId;
    const sourceDetails = config.role === 'admin' && project.source_key
      ? `<div class="project-card-meta project-source-meta">
          <span><strong>Original category:</strong> ${escapeHtml(project.source_project_category || 'Not provided')}</span>
          <span><strong>Source status:</strong> ${escapeHtml(project.source_status || 'Not provided')}</span>
          <span><strong>Target group:</strong> ${escapeHtml(project.target_group || 'Not provided')}</span>
          <span><strong>Estimated budget:</strong> ${escapeHtml(project.estimated_budget_text || 'Not provided')}</span>
          <span><strong>Funders / donors:</strong> ${escapeHtml(project.funders_or_donors || 'Not provided')}</span>
          <span><strong>Source reference:</strong> ${escapeHtml(project.source_reference || 'Not provided')}</span>
        </div>`
      : '';
    let actions = '';
    if (config.role === 'admin') {
      actions = `<div class="project-card-footer"><span>${project.application_count || 0} applications</span>
        <button class="button ${project.is_published ? 'button-outline' : 'button-primary'} button-small" type="button" data-project-publish="${escapeHtml(project.id)}" data-published="${Boolean(project.is_published)}">${project.is_published ? 'Unpublish' : 'Publish project'}</button></div>`;
    } else if (application) {
      actions = `<div class="project-card-footer project-application-state">
        <span class="application-status-badge ${escapeHtml(application.status)}">${escapeHtml(application.status.replace('_', ' '))}</span>
        <span>Process: ${escapeHtml(application.process_status.replace('_', ' '))}</span></div>`;
    } else if (project.is_published && !owner) {
      actions = `<div class="project-card-footer"><button class="button button-primary button-small" type="button" data-open-application="${escapeHtml(project.id)}" aria-expanded="false">Apply to project</button></div>
        <form class="project-application-form" data-project-application="${escapeHtml(project.id)}" hidden>
          <label><span>Message to the project team (optional)</span><textarea name="message" maxlength="2000" rows="3" placeholder="Briefly introduce your interest and experience"></textarea></label>
          <div class="project-form-actions"><button class="button button-primary button-small" type="submit">Submit application</button><button class="button button-outline button-small" type="button" data-cancel-application>Cancel</button></div>
          <p class="project-form-message" data-application-message role="status" hidden></p>
        </form>`;
    } else if (!project.is_published && owner) {
      actions = '<div class="project-card-footer"><span class="project-review-note">Awaiting administrator review</span></div>';
    }
    return `<article class="project-card" data-project-card="${escapeHtml(project.id)}">
      <div class="project-card-top"><span class="project-publish-badge ${project.is_published ? 'published' : ''}">${project.is_published ? 'Published' : 'Draft · admin only'}</span><span class="project-stage">${escapeHtml(project.stage)}</span></div>
      <h3><a href="/projects?project_id=${encodeURIComponent(project.id)}">${escapeHtml(project.title)}</a></h3>
      <p class="project-location">${escapeHtml(project.country)}${project.community_or_province ? ` · ${escapeHtml(project.community_or_province)}` : ''} · ${escapeHtml(project.sector)}</p>
      <p class="project-description">${escapeHtml(project.description || 'No description provided.')}</p>
      <div class="project-card-meta"><span>${escapeHtml(project.primary_category || 'General focus')}</span><span>${escapeHtml(project.church_preference)}</span>${project.budget_usd !== null ? `<span>Budget: $${Number(project.budget_usd).toLocaleString('en')}</span>` : ''}</div>
      ${sourceDetails}
      ${config.role === 'admin' || project.is_published ? `<a class="project-support-link" href="/fundraising?project_id=${encodeURIComponent(project.id)}">View pledge tracker ↗</a>` : ''}
      ${actions}
    </article>`;
  }

  function milestoneCard(milestone, canManage) {
    if (!canManage) {
      return `<article class="milestone-row">
        <div><strong>${escapeHtml(milestone.title)}</strong><small>${escapeHtml(milestone.description || 'No description provided.')}${milestone.due_date ? ` · Due ${escapeHtml(milestone.due_date)}` : ''}</small></div>
        <span class="milestone-status ${escapeHtml(milestone.status)}">${escapeHtml(milestone.status.replace('_', ' '))}</span>
      </article>`;
    }
    return `<form class="milestone-row milestone-edit-form" data-update-milestone="${escapeHtml(milestone.id)}">
      <label><span>Milestone</span><input name="title" maxlength="160" value="${escapeHtml(milestone.title)}" required></label>
      <label><span>Due date</span><input name="due_date" type="date" value="${escapeHtml(milestone.due_date || '')}"></label>
      <label><span>Status</span><select name="status">${['planned','in_progress','completed','blocked'].map((status) => `<option value="${status}" ${milestone.status === status ? 'selected' : ''}>${status.replace('_', ' ')}</option>`).join('')}</select></label>
      <label class="milestone-description"><span>Description</span><textarea name="description" maxlength="2000" rows="2">${escapeHtml(milestone.description || '')}</textarea></label>
      <div class="project-form-actions"><button class="button button-outline button-small" type="submit">Save milestone</button><button class="button button-outline button-small" type="button" data-delete-milestone="${escapeHtml(milestone.id)}">Delete</button></div>
      <p class="project-form-message" data-milestone-message role="status" hidden></p>
    </form>`;
  }

  async function refreshMilestones() {
    if (!milestoneList) return;
    const projectId = milestoneList.dataset.projectMilestones;
    const result = await api(`/api/projects/${encodeURIComponent(projectId)}/milestones`);
    const milestones = result.milestones || [];
    milestoneList.innerHTML = milestones.length
      ? milestones.map((milestone) => milestoneCard(milestone, result.can_manage)).join('')
      : '<div class="platform-empty compact-empty"><h3>No milestones yet</h3><p>Project owners can add planned delivery milestones.</p></div>';
    const totals = (result.pledge_totals || []).map((item) =>
      `${escapeHtml(item.currency)} ${Number(item.amount).toLocaleString('en', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
    const progress = document.querySelector('[data-project-funding-progress]');
    if (progress) progress.textContent = totals.length
      ? `Tracked pledges (not payment-verified): ${totals.join(' · ')}`
      : 'No pledges have been recorded for this project yet.';
  }

  function applicationCard(application) {
    const applicant = application.applicant || {};
    return `<article class="application-card" data-application-card="${escapeHtml(application.id)}">
      <div class="application-card-copy">
        <div class="application-card-heading"><strong>${escapeHtml(applicant.full_name || applicant.email || 'Member')}</strong><span>${escapeHtml(applicant.email || '')}</span></div>
        <h3>${escapeHtml(application.project_title)}</h3>
        <p>${escapeHtml(application.message || 'No accompanying message.')}</p>
        <small>Submitted ${new Date(application.created_at).toLocaleString('en')}</small>
      </div>
      <form class="application-review-form" data-review-application="${escapeHtml(application.id)}">
        <label><span>Decision</span><select name="status">${statusOptions.map((status) => `<option value="${status}" ${application.status === status ? 'selected' : ''}>${status}</option>`).join('')}</select></label>
        <label><span>Process status</span><select name="process_status">${processOptions.map((status) => `<option value="${status}" ${application.process_status === status ? 'selected' : ''}>${status}</option>`).join('')}</select></label>
        <button class="button button-primary button-small" type="submit">Save review</button>
        <p class="project-form-message" data-review-message role="status" hidden></p>
      </form>
    </article>`;
  }

  function memberApplicationRow(application) {
    return `<article class="member-application-row" data-member-application="${escapeHtml(application.id)}">
      <div><strong>${escapeHtml(application.project_title)}</strong><small>Applied ${new Date(application.created_at).toLocaleDateString('en')}</small></div>
      <span class="application-status-badge ${escapeHtml(application.status)}">${escapeHtml(application.status.replace('_', ' '))}</span>
      <span class="application-process-badge">${escapeHtml(application.process_status.replace('_', ' '))}</span>
    </article>`;
  }

  function renderBoard(board) {
    const parameters = new URLSearchParams(window.location.search);
    const projects = (board.projects || []).filter((project) =>
      (!parameters.get('country') || project.country === parameters.get('country'))
      && (!parameters.get('sector') || project.sector === parameters.get('sector'))
      && (!parameters.get('stage') || project.stage === parameters.get('stage')));
    projectList.innerHTML = projects.length
      ? projects.map(projectCard).join('')
      : '<div class="platform-empty"><h3>No projects to show yet</h3><p>Published projects seeking sponsor support will appear here.</p></div>';

    if (config.role === 'admin' && applicationList) {
      const applications = board.applications || [];
      applicationList.innerHTML = applications.map(applicationCard).join('');
      document.querySelector('[data-application-count]').textContent = String(applications.length);
      document.querySelector('[data-no-applications]')?.remove();
      if (!applications.length && !document.querySelector('[data-no-applications]')) {
        applicationList.insertAdjacentHTML('afterend', '<div class="platform-empty compact-empty" data-no-applications><h3>No applications yet</h3><p>Applications to published projects will arrive here.</p></div>');
      }
    } else if (memberApplications) {
      const applications = board.applications || [];
      memberApplications.innerHTML = applications.map(memberApplicationRow).join('');
      document.querySelector('[data-no-member-applications]')?.remove();
      if (!applications.length && !document.querySelector('[data-no-member-applications]')) {
        memberApplications.insertAdjacentHTML('afterend', '<div class="platform-empty compact-empty" data-no-member-applications><h3>No applications yet</h3><p>Apply to a published project to see your progress here.</p></div>');
      }
    }
  }

  async function refreshBoard() {
    const result = await api('/api/project-board');
    renderBoard(result);
    if (syncStatus) syncStatus.textContent = 'Project board is up to date';
  }

  function showSyncError(error) {
    if (syncStatus) syncStatus.textContent = `Live refresh unavailable: ${error.message}`;
  }

  projectList.addEventListener('click', async (event) => {
    const openButton = event.target.closest('[data-open-application]');
    const publishButton = event.target.closest('[data-project-publish]');
    if (openButton) {
      const form = projectList.querySelector(`[data-project-application="${CSS.escape(openButton.dataset.openApplication)}"]`);
      if (form) {
        form.hidden = !form.hidden;
        openButton.setAttribute('aria-expanded', String(!form.hidden));
      }
      return;
    }
    if (publishButton) {
      publishButton.disabled = true;
      try {
        await api(`/api/admin/projects/${encodeURIComponent(publishButton.dataset.projectPublish)}/publication`, {
          method: 'PATCH',
          body: { is_published: publishButton.dataset.published !== 'true' }
        });
        showToast(publishButton.dataset.published === 'true' ? 'Project unpublished.' : 'Project published for sponsors.');
        await refreshBoard();
      } catch (error) {
        publishButton.disabled = false;
        showToast(error.message, true);
      }
      return;
    }
    const cancelButton = event.target.closest('[data-cancel-application]');
    if (cancelButton) {
      const form = cancelButton.closest('[data-project-application]');
      form.hidden = true;
      const open = projectList.querySelector(`[data-open-application="${CSS.escape(form.dataset.projectApplication)}"]`);
      open?.setAttribute('aria-expanded', 'false');
    }
  });

  projectList.addEventListener('submit', async (event) => {
    const form = event.target.closest('[data-project-application]');
    if (!form) return;
    event.preventDefault();
    const button = form.querySelector('button[type="submit"]');
    const message = form.querySelector('[data-application-message]');
    button.disabled = true;
    message.hidden = true;
    try {
      const result = await api(`/api/projects/${encodeURIComponent(form.dataset.projectApplication)}/applications`, {
        method: 'POST',
        body: { message: form.elements.message.value }
      });
      showToast('Your application has been submitted.');
      await refreshBoard();
      document.querySelector(`[data-member-application="${CSS.escape(result.application.id)}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } catch (error) {
      message.textContent = error.message;
      message.hidden = false;
      button.disabled = false;
    }
  });

  const createForm = document.getElementById('project-create-form');
  if (createForm) {
    createForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      const button = createForm.querySelector('button[type="submit"]');
      const notice = createForm.querySelector('[data-project-form-message]');
      button.disabled = true;
      notice.hidden = true;
      try {
        const values = Object.fromEntries(new FormData(createForm).entries());
        await api('/api/projects', { method: 'POST', body: values });
        createForm.reset();
        notice.textContent = config.role === 'admin'
          ? 'Project created as unpublished. Publish it when sponsors can review and support it.'
          : 'Project submitted for review. Sponsors will be able to discover it after publication.';
        notice.hidden = false;
        await refreshBoard();
      } catch (error) {
        notice.textContent = error.message;
        notice.classList.add('error');
        notice.hidden = false;
      } finally {
        button.disabled = false;
      }
    });
  }

  const projectUpdateForm = document.querySelector('[data-update-project]');
  if (projectUpdateForm) {
    projectUpdateForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      const button = projectUpdateForm.querySelector('button[type="submit"]');
      const notice = projectUpdateForm.querySelector('[data-project-update-message]');
      button.disabled = true;
      notice.hidden = true;
      try {
        await api(`/api/projects/${encodeURIComponent(projectUpdateForm.dataset.updateProject)}`, {
          method: 'PUT',
          body: Object.fromEntries(new FormData(projectUpdateForm).entries())
        });
        notice.textContent = 'Project details and targets saved.';
        notice.hidden = false;
        window.setTimeout(() => window.location.reload(), 450);
      } catch (error) {
        notice.textContent = error.message;
        notice.classList.add('error');
        notice.hidden = false;
        button.disabled = false;
      }
    });
  }

  const milestoneCreateForm = document.querySelector('[data-create-milestone]');
  if (milestoneCreateForm && milestoneList) {
    milestoneCreateForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      const button = milestoneCreateForm.querySelector('button[type="submit"]');
      const notice = milestoneCreateForm.querySelector('[data-milestone-message]');
      button.disabled = true;
      notice.hidden = true;
      try {
        await api(`/api/projects/${encodeURIComponent(milestoneList.dataset.projectMilestones)}/milestones`, {
          method: 'POST',
          body: Object.fromEntries(new FormData(milestoneCreateForm).entries())
        });
        milestoneCreateForm.reset();
        await refreshMilestones();
      } catch (error) {
        notice.textContent = error.message;
        notice.classList.add('error');
        notice.hidden = false;
      } finally {
        button.disabled = false;
      }
    });

    milestoneList.addEventListener('submit', async (event) => {
      const form = event.target.closest('[data-update-milestone]');
      if (!form) return;
      event.preventDefault();
      const button = form.querySelector('button[type="submit"]');
      const notice = form.querySelector('[data-milestone-message]');
      button.disabled = true;
      notice.hidden = true;
      try {
        await api(`/api/projects/${encodeURIComponent(milestoneList.dataset.projectMilestones)}/milestones/${encodeURIComponent(form.dataset.updateMilestone)}`, {
          method: 'PATCH',
          body: Object.fromEntries(new FormData(form).entries())
        });
        await refreshMilestones();
      } catch (error) {
        notice.textContent = error.message;
        notice.classList.add('error');
        notice.hidden = false;
        button.disabled = false;
      }
    });

    milestoneList.addEventListener('click', async (event) => {
      const button = event.target.closest('[data-delete-milestone]');
      if (!button) return;
      button.disabled = true;
      try {
        await api(`/api/projects/${encodeURIComponent(milestoneList.dataset.projectMilestones)}/milestones/${encodeURIComponent(button.dataset.deleteMilestone)}`, { method: 'DELETE' });
        await refreshMilestones();
      } catch (error) {
        showToast(error.message, true);
        button.disabled = false;
      }
    });
  }

  if (applicationList) {
    applicationList.addEventListener('submit', async (event) => {
      const form = event.target.closest('[data-review-application]');
      if (!form) return;
      event.preventDefault();
      const button = form.querySelector('button[type="submit"]');
      const notice = form.querySelector('[data-review-message]');
      button.disabled = true;
      notice.hidden = true;
      try {
        await api(`/api/admin/project-applications/${encodeURIComponent(form.dataset.reviewApplication)}`, {
          method: 'PATCH',
          body: {
            status: form.elements.status.value,
            process_status: form.elements.process_status.value
          }
        });
        showToast('Application review saved. The applicant has been notified.');
        await refreshBoard();
      } catch (error) {
        notice.textContent = error.message;
        notice.classList.add('error');
        notice.hidden = false;
        button.disabled = false;
      }
    });
  }

  const logoutButton = document.getElementById('logout-button');
  logoutButton?.addEventListener('click', async () => {
    logoutButton.disabled = true;
    try {
      await api('/api/auth/logout', { method: 'POST', body: '{}' });
      window.location.assign('/login');
    } catch (error) {
      logoutButton.disabled = false;
      showToast(error.message, true);
    }
  });

  const source = new EventSource('/api/live/events');
  source.addEventListener('live-update', (event) => {
    const update = JSON.parse(event.data);
    if (['projects', 'applications'].includes(update.resource)) {
      refreshBoard().catch(showSyncError);
    }
    if (['projects', 'pledges'].includes(update.resource)) refreshMilestones().catch(showSyncError);
  });
  source.addEventListener('live-connection', (event) => {
    const connection = JSON.parse(event.data);
    if (syncStatus) {
      syncStatus.textContent = connection.connected
        ? 'Live project updates connected'
        : 'Live updates reconnecting; 15-second refresh is active';
    }
  });
  source.onerror = () => {
    document.documentElement.dataset.liveUpdates = 'polling';
    if (syncStatus) syncStatus.textContent = 'Live updates reconnecting; 15-second refresh is active';
  };
  refreshBoard().catch(showSyncError);
  refreshMilestones().catch(showSyncError);
  refreshTimer = window.setInterval(() => {
    if (!document.hidden) {
      refreshBoard().catch(showSyncError);
      refreshMilestones().catch(showSyncError);
    }
  }, 15000);
  window.addEventListener('pagehide', () => {
    source.close();
    window.clearInterval(refreshTimer);
    window.clearTimeout(toastTimer);
  }, { once: true });
})();
