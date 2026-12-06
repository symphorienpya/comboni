(() => {
  const root = document.querySelector('[data-notifications]');
  if (!root) return;

  const button = root.querySelector('.notification-trigger');
  const panel = root.querySelector('[data-notification-panel]');
  const list = root.querySelector('[data-notification-list]');
  const count = root.querySelector('[data-notification-count]');
  const status = root.querySelector('[data-notification-status]');
  const toast = root.querySelector('[data-notification-toast]');
  const knownIds = new Set();
  let hasLoaded = false;
  let toastTimer;

  const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[character]));

  function showToast(message) {
    toast.textContent = message;
    toast.classList.add('visible');
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => toast.classList.remove('visible'), 4200);
  }

  function render(notifications) {
    const unread = notifications.filter((notification) => !notification.is_read).length;
    count.textContent = String(unread);
    count.hidden = unread === 0;
    button.setAttribute('aria-label', unread ? `Notifications, ${unread} unread` : 'Notifications');
    if (!notifications.length) {
      list.innerHTML = '<p class="notification-empty">You’re all caught up.</p>';
      return;
    }
    list.innerHTML = notifications.map((notification) => `
      <button class="notification-item ${notification.is_read ? '' : 'unread'}" type="button" data-notification-id="${escapeHtml(notification.id)}" data-notification-href="${escapeHtml(notification.href || '')}">
        <strong>${escapeHtml(notification.title)}</strong>
        <span>${escapeHtml(notification.message)}</span>
        <small>${new Date(notification.created_at).toLocaleString('en')}</small>
      </button>`).join('');
  }

  async function refresh(showNew) {
    const response = await fetch('/api/notifications', { cache: 'no-store' });
    const result = await response.json().catch(() => ({}));
    if (response.status === 401) {
      window.location.assign('/login');
      return;
    }
    if (!response.ok) throw new Error(result.error || `Notifications unavailable (HTTP ${response.status}).`);
    const notifications = result.notifications || [];
    if (showNew && hasLoaded) {
      const newItems = notifications.filter((notification) => !knownIds.has(notification.id) && !notification.is_read);
      if (newItems.length) showToast(newItems[0].title);
    }
    notifications.forEach((notification) => knownIds.add(notification.id));
    render(notifications);
    hasLoaded = true;
    status.textContent = 'Updates refresh automatically';
  }

  button.addEventListener('click', () => {
    const opening = panel.hidden;
    panel.hidden = !opening;
    button.setAttribute('aria-expanded', String(opening));
    if (opening) refresh(false).catch((error) => { status.textContent = error.message; });
  });
  root.querySelector('[data-notification-close]').addEventListener('click', () => {
    panel.hidden = true;
    button.setAttribute('aria-expanded', 'false');
    button.focus();
  });
  list.addEventListener('click', async (event) => {
    const item = event.target.closest('[data-notification-id]');
    if (!item) return;
    const wasUnread = item.classList.contains('unread');
    const href = item.dataset.notificationHref;
    if (!wasUnread) {
      if (href) window.location.assign(href);
      return;
    }
    item.disabled = true;
    try {
      const response = await fetch(`/api/notifications/${encodeURIComponent(item.dataset.notificationId)}/read`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: '{}'
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'Could not mark notification as read.');
      await refresh(false);
      if (href) window.location.assign(href);
    } catch (error) {
      item.disabled = false;
      status.textContent = error.message;
    }
  });

  const source = new EventSource('/api/live/events');
  source.addEventListener('live-connection', (event) => {
    const connection = JSON.parse(event.data);
    status.textContent = connection.connected
      ? 'Live updates connected'
      : 'Live updates reconnecting; automatic refresh is active';
  });
  source.addEventListener('live-update', (event) => {
    const update = JSON.parse(event.data);
    if (update.resource === 'notifications' || update.resource === 'applications' || update.resource === 'messages') {
      refresh(true).catch((error) => { status.textContent = error.message; });
    }
  });
  source.onerror = () => {
    status.textContent = 'Live updates reconnecting; automatic refresh is active';
  };

  refresh(false).catch((error) => { status.textContent = error.message; });
  const refreshTimer = window.setInterval(() => {
    if (!document.hidden) refresh(true).catch((error) => { status.textContent = error.message; });
  }, 10000);
  window.addEventListener('pagehide', () => {
    source.close();
    window.clearInterval(refreshTimer);
    window.clearTimeout(toastTimer);
  }, { once: true });
})();
