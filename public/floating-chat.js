(() => {
  const root = document.querySelector('[data-floating-chat]');
  if (!root) return;

  const userId = root.dataset.chatUserId;
  const trigger = root.querySelector('.floating-chat-trigger');
  const panel = root.querySelector('[data-chat-panel]');
  const status = root.querySelector('[data-chat-status]');
  const title = root.querySelector('[data-chat-title]');
  const unreadBadge = root.querySelector('[data-chat-unread]');
  const conversationList = root.querySelector('[data-chat-conversations]');
  const thread = root.querySelector('[data-chat-thread]');
  const compose = root.querySelector('[data-chat-compose]');
  const input = compose.elements.body;
  const errorMessage = root.querySelector('[data-chat-error]');
  const backButton = root.querySelector('[data-chat-back]');
  const closeButton = root.querySelector('[data-chat-close]');
  const conversationsUrl = '/api/conversations';
  let conversations = [];
  let selectedConversationId = null;
  let requestInProgress = false;
  let refreshRequested = false;
  let refreshTimer;

  const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[character]));

  async function api(url, options = {}) {
    const response = await fetch(url, {
      ...options,
      cache: 'no-store',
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

  function showError(message) {
    errorMessage.textContent = message;
    errorMessage.hidden = false;
  }

  function updateUnreadCount() {
    const count = conversations.reduce((total, item) => total + (Number(item.unread_count) || 0), 0);
    unreadBadge.textContent = count > 99 ? '99+' : String(count);
    unreadBadge.hidden = count === 0;
    trigger.setAttribute('aria-label', count ? `Open messages, ${count} unread` : 'Open messages');
  }

  function renderConversationList() {
    if (!conversations.length) {
      conversationList.innerHTML = '<div class="floating-chat-empty"><span class="floating-chat-empty-icon" aria-hidden="true">✓</span><strong>You’re all caught up</strong><small>Start or find a conversation on the messages page.</small><a href="/messages">Open messages</a></div>';
      return;
    }

    conversationList.innerHTML = conversations.map((conversation) => {
      const participants = (conversation.participants || [])
        .map((participant) => participant.full_name || participant.email)
        .filter(Boolean)
        .join(', ');
      const latest = conversation.latest_message;
      const preview = latest
        ? `${latest.sender_id === userId ? 'You: ' : ''}${latest.body}`
        : 'No messages yet';
      return `<button type="button" class="floating-chat-conversation ${conversation.id === selectedConversationId ? 'selected' : ''}" data-chat-conversation="${escapeHtml(conversation.id)}">
        <span class="floating-chat-avatar" aria-hidden="true">${escapeHtml((participants || conversation.title || 'C').slice(0, 1).toUpperCase())}</span>
        <span class="floating-chat-conversation-copy">
          <strong>${escapeHtml(conversation.title || 'Conversation')}</strong>
          <small>${escapeHtml(participants || 'Private conversation')}</small>
          <span>${escapeHtml(preview)}</span>
        </span>
        ${conversation.unread_count ? `<span class="floating-chat-item-unread">${Number(conversation.unread_count) > 99 ? '99+' : Number(conversation.unread_count)}</span>` : ''}
      </button>`;
    }).join('');
  }

  function renderMessages(messages) {
    thread.innerHTML = messages.length ? messages.map((message) => {
      const date = new Date(message.created_at);
      const time = Number.isNaN(date.getTime()) ? '' : date.toLocaleString('en');
      return `<article class="floating-chat-message ${message.is_mine ? 'mine' : ''}">
        <strong>${escapeHtml(message.sender_name || 'Member')}</strong>
        <p>${escapeHtml(message.body)}</p>
        <time datetime="${escapeHtml(message.created_at)}">${escapeHtml(time)}</time>
      </article>`;
    }).join('') : '<p class="floating-chat-empty">No messages yet. Send the first message.</p>';
    thread.scrollTop = thread.scrollHeight;
  }

  async function loadSelectedConversation() {
    const conversation = conversations.find((item) => item.id === selectedConversationId);
    if (!conversation) return;
    title.textContent = conversation.title || 'Conversation';
    const people = (conversation.participants || [])
      .map((participant) => participant.full_name || participant.email)
      .filter(Boolean)
      .join(', ');
    thread.innerHTML = '<p class="floating-chat-empty">Loading messages…</p>';
    thread.hidden = false;
    conversationList.hidden = true;
    compose.hidden = false;
    backButton.hidden = false;

    const { messages } = await api(`/api/conversations/${encodeURIComponent(conversation.id)}/messages`);
    renderMessages(messages || []);
    await api(`/api/conversations/${encodeURIComponent(conversation.id)}/read`, { method: 'PATCH', body: {} });
    conversation.unread_count = 0;
    updateUnreadCount();
    status.textContent = people || 'Private conversation';
  }

  async function refresh() {
    if (requestInProgress) {
      refreshRequested = true;
      return;
    }
    requestInProgress = true;
    errorMessage.hidden = true;
    try {
      do {
        refreshRequested = false;
        const result = await api(conversationsUrl);
        conversations = result.conversations || [];
        updateUnreadCount();
        renderConversationList();
        status.textContent = 'Synced with your messages';

        if (selectedConversationId && panel.hidden === false) {
          if (conversations.some((item) => item.id === selectedConversationId)) {
            await loadSelectedConversation();
          } else {
            selectedConversationId = null;
            title.textContent = 'Messages';
            status.textContent = 'Choose a conversation';
            thread.hidden = true;
            compose.hidden = true;
            backButton.hidden = true;
            conversationList.hidden = false;
          }
        }
      } while (refreshRequested);
    } catch (error) {
      status.textContent = 'Unable to sync';
      showError(error.message);
      if (!conversations.length) {
        conversationList.innerHTML = `<p class="floating-chat-empty">${escapeHtml(error.message)}</p>`;
      }
    } finally {
      requestInProgress = false;
    }
  }

  function openPanel() {
    panel.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
    refresh();
  }

  function closePanel() {
    panel.hidden = true;
    trigger.setAttribute('aria-expanded', 'false');
    trigger.focus();
  }

  trigger.addEventListener('click', () => {
    if (panel.hidden) openPanel();
    else closePanel();
  });
  closeButton.addEventListener('click', closePanel);
  backButton.addEventListener('click', () => {
    selectedConversationId = null;
    title.textContent = 'Messages';
    status.textContent = 'Your recent conversations';
    thread.hidden = true;
    compose.hidden = true;
    backButton.hidden = true;
    conversationList.hidden = false;
    renderConversationList();
  });

  conversationList.addEventListener('click', async (event) => {
    const button = event.target.closest('[data-chat-conversation]');
    if (!button) return;
    selectedConversationId = button.dataset.chatConversation;
    errorMessage.hidden = true;
    try {
      await loadSelectedConversation();
      renderConversationList();
    } catch (error) {
      showError(error.message);
    }
  });

  compose.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!selectedConversationId || !input.value.trim()) return;
    const button = compose.querySelector('button[type="submit"]');
    const body = input.value.trim();
    button.disabled = true;
    errorMessage.hidden = true;
    try {
      await api(`/api/conversations/${encodeURIComponent(selectedConversationId)}/messages`, {
        method: 'POST',
        body: { body }
      });
      input.value = '';
      await refresh();
      input.focus();
    } catch (error) {
      showError(error.message);
    } finally {
      button.disabled = false;
    }
  });

  const liveUpdates = new EventSource('/api/live/events');
  liveUpdates.addEventListener('live-connection', (event) => {
    const connection = JSON.parse(event.data);
    status.textContent = connection.connected ? 'Live updates connected' : 'Live updates reconnecting';
  });
  liveUpdates.addEventListener('live-update', (event) => {
    const update = JSON.parse(event.data);
    if (update.resource === 'messages') refresh();
  });
  liveUpdates.onerror = () => {
    status.textContent = 'Reconnecting; automatic refresh is active';
  };

  refresh();
  refreshTimer = window.setInterval(() => {
    if (!document.hidden) refresh();
  }, 15000);
  window.addEventListener('pagehide', () => {
    liveUpdates.close();
    window.clearInterval(refreshTimer);
  }, { once: true });
})();
