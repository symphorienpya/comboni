(() => {
  const root = document.querySelector('[data-sponsor-admin]');
  const message = root.querySelector('[data-admin-message]');

  async function responseJson(response) {
    const result = await response.json().catch(() => ({}));
    if (response.status === 401) {
      window.location.assign('/login');
      throw new Error('Your session has ended. Please sign in again.');
    }
    if (!response.ok) throw new Error(result.error || 'The request could not be completed.');
    return result;
  }

  function showMessage(text, isError = false) {
    message.textContent = text;
    message.classList.toggle('error', isError);
    message.hidden = false;
  }

  function reloadIfIdle() {
    if (!root.querySelector('input:focus, select:focus, textarea:focus')) window.location.reload();
  }

  async function submitJson(url, body, method = 'POST') {
    return responseJson(await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    }));
  }

  const createForm = document.getElementById('sponsor-create-form');
  createForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = createForm.querySelector('button[type="submit"]');
    button.disabled = true;
    message.hidden = true;
    try {
      const result = await submitJson('/api/admin/sponsors', Object.fromEntries(new FormData(createForm).entries()));
      showMessage([result.message, result.warning].filter(Boolean).join(' '), Boolean(result.warning));
      createForm.reset();
      window.setTimeout(reloadIfIdle, result.warning ? 3200 : 1000);
    } catch (error) {
      showMessage(error.message, true);
      button.disabled = false;
    }
  });

  const assignmentForm = document.getElementById('sponsor-assignment-form');
  assignmentForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = assignmentForm.querySelector('button[type="submit"]');
    button.disabled = true;
    message.hidden = true;
    try {
      const result = await submitJson('/api/admin/sponsor-assignments', Object.fromEntries(new FormData(assignmentForm).entries()));
      showMessage([result.warning].filter(Boolean).join(' ') || 'Project assignment saved.');
      assignmentForm.reset();
      window.setTimeout(reloadIfIdle, result.warning ? 3200 : 700);
    } catch (error) {
      showMessage(error.message, true);
      button.disabled = false;
    }
  });

  root.addEventListener('click', async (event) => {
    const button = event.target.closest('button');
    if (!button) return;
    const reviewId = button.dataset.reviewOpportunity;
    const sponsorId = button.dataset.sponsorId;
    button.disabled = true;
    message.hidden = true;
    try {
      if (reviewId) {
        const note = root.querySelector(`[data-review-note="${CSS.escape(reviewId)}"]`)?.value || '';
        const result = await submitJson(`/api/admin/sponsor-opportunities/${encodeURIComponent(reviewId)}/review`, {
          status: button.dataset.status,
          admin_note: note
        }, 'PATCH');
        showMessage(result.warning || `Opportunity ${button.dataset.status}.`);
      } else if (button.hasAttribute('data-toggle-sponsor')) {
        const result = await submitJson(`/api/admin/sponsors/${encodeURIComponent(sponsorId)}`, {
          is_active: button.dataset.toggleSponsor === 'activate'
        }, 'PATCH');
        showMessage(result.warning || `Sponsor ${button.dataset.toggleSponsor}d.`);
      } else if (button.hasAttribute('data-remove-assignment')) {
        const url = `/api/admin/sponsor-assignments/${encodeURIComponent(sponsorId)}/${encodeURIComponent(button.dataset.projectId)}`;
        await responseJson(await fetch(url, { method: 'DELETE' }));
        showMessage('Project assignment removed.');
      } else {
        button.disabled = false;
        return;
      }
      window.setTimeout(reloadIfIdle, 700);
    } catch (error) {
      showMessage(error.message, true);
      button.disabled = false;
    }
  });

  let liveConnected = false;
  const liveSource = new EventSource('/api/live/events');
  liveSource.addEventListener('live-connection', (event) => {
    liveConnected = Boolean(JSON.parse(event.data).connected);
  });
  liveSource.addEventListener('live-update', (event) => {
    const { resource } = JSON.parse(event.data);
    if (resource === 'sponsors' || resource === 'projects') reloadIfIdle();
  });
  liveSource.onerror = () => { liveConnected = false; };

  const poll = window.setInterval(() => {
    if (!document.hidden && !liveConnected) reloadIfIdle();
  }, 30000);
  window.addEventListener('pagehide', () => {
    window.clearInterval(poll);
    liveSource.close();
  }, { once: true });

  document.getElementById('logout-button').addEventListener('click', async (event) => {
    event.currentTarget.disabled = true;
    try {
      await responseJson(await fetch('/api/auth/logout', { method: 'POST' }));
      window.location.assign('/login');
    } catch (error) {
      showMessage(error.message, true);
      event.currentTarget.disabled = false;
    }
  });
})();
