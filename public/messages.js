(() => {
  const config = window.MESSAGE_PAGE;
  const conversationList = document.querySelector('[data-conversation-list]');
  const messageList = document.querySelector('[data-message-list]');
  const sendForm = document.querySelector('[data-message-form]');
  const composeForm = document.getElementById('new-conversation-form');
  const status = document.querySelector('[data-message-sync-status]');
  const typeSelect = document.getElementById('conversation-type');
  let conversations = [];
  let selectedId = new URLSearchParams(window.location.search).get('conversation_id');
  let pollTimer;
  let loading = false;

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

  function composeFields() {
    const project = document.querySelector('[data-project-field]');
    const contact = document.querySelector('[data-contact-field]');
    const subject = document.querySelector('[data-subject-field]');
    const direct = typeSelect.value === 'direct';
    project.hidden = direct;
    contact.hidden = !direct;
    subject.hidden = !direct;
    project.querySelector('select').required = !direct;
    contact.querySelector('select').required = direct;
  }

  function renderConversationList() {
    if (!conversations.length) {
      conversationList.innerHTML = '<div class="platform-empty compact-empty"><h3>No conversations yet</h3><p>Start a project thread or private message above.</p></div>';
      return;
    }
    conversationList.innerHTML = conversations.map((conversation) => {
      const person = conversation.participants.map((participant) => participant.full_name || participant.email).join(', ');
      const latest = conversation.latest_message;
      return `<button type="button" class="conversation-item ${conversation.id === selectedId ? 'selected' : ''}" data-conversation-id="${escapeHtml(conversation.id)}" aria-current="${conversation.id === selectedId ? 'true' : 'false'}">
        <span class="conversation-item-heading"><strong>${escapeHtml(conversation.title)}</strong>${conversation.unread_count ? `<span class="project-queue-count" aria-label="${conversation.unread_count} unread">${conversation.unread_count}</span>` : ''}</span>
        <small>${escapeHtml(person || 'Conversation')}</small>
        <span>${latest ? `${escapeHtml(latest.sender_id === config.userId ? 'You: ' : '')}${escapeHtml(latest.body)}` : 'No messages yet'}</span>
      </button>`;
    }).join('');
  }

  function renderMessages(messages) {
    messageList.innerHTML = messages.length ? messages.map((message) => `
      <article class="message-bubble ${message.is_mine ? 'mine' : ''}">
        <div><strong>${escapeHtml(message.sender_name)}</strong><time datetime="${escapeHtml(message.created_at)}">${new Date(message.created_at).toLocaleString('en')}</time></div>
        <p>${escapeHtml(message.body)}</p>
      </article>`).join('') : '<p class="platform-empty compact-empty">No messages here yet. Send the first message.</p>';
    messageList.scrollTop = messageList.scrollHeight;
  }

  async function loadMessages(conversationId) {
    const conversation = conversations.find((item) => item.id === conversationId);
    if (!conversation) return;
    selectedId = conversationId;
    renderConversationList();
    document.querySelector('[data-selected-conversation-title]').textContent = conversation.title;
    document.querySelector('[data-selected-conversation-participants]').textContent =
      conversation.participants.map((participant) => participant.full_name || participant.email).join(', ') || 'Private conversation';
    sendForm.hidden = false;
    messageList.innerHTML = '<p class="dashboard-loading">Loading messages…</p>';
    try {
      const { messages } = await api(`/api/conversations/${encodeURIComponent(conversationId)}/messages`);
      renderMessages(messages);
      await api(`/api/conversations/${encodeURIComponent(conversationId)}/read`, { method: 'PATCH', body: '{}' });
      conversations = await fetchConversations();
      renderConversationList();
    } catch (error) {
      messageList.innerHTML = `<p class="project-form-message error">${escapeHtml(error.message)}</p>`;
    }
  }

  async function fetchConversations() {
    const result = await api('/api/conversations');
    return result.conversations || [];
  }

  async function refresh(preserveSelection = true) {
    if (loading) return;
    loading = true;
    try {
      conversations = await fetchConversations();
      renderConversationList();
      status.textContent = 'Messages refresh automatically';
      const current = conversations.find((conversation) => conversation.id === selectedId);
      if (current && preserveSelection) {
        const { messages } = await api(`/api/conversations/${encodeURIComponent(selectedId)}/messages`);
        renderMessages(messages);
        await api(`/api/conversations/${encodeURIComponent(selectedId)}/read`, { method: 'PATCH', body: '{}' });
      } else if (conversations.length) {
        const first = conversations.find((conversation) => conversation.id === selectedId) || conversations[0];
        await loadMessages(first.id);
      } else {
        selectedId = null;
        sendForm.hidden = true;
        document.querySelector('[data-selected-conversation-title]').textContent = 'Select a conversation';
        document.querySelector('[data-selected-conversation-participants]').textContent = 'Messages are private to the participants.';
        messageList.innerHTML = '<p class="platform-empty compact-empty">Choose a conversation to view messages.</p>';
      }
    } catch (error) {
      status.textContent = error.message;
      if (!conversations.length) {
        conversationList.innerHTML = `<p class="project-form-message error">${escapeHtml(error.message)}</p>`;
      }
    } finally {
      loading = false;
    }
  }

  typeSelect.addEventListener('change', composeFields);
  composeFields();
  composeForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = composeForm.querySelector('button[type="submit"]');
    const notice = composeForm.querySelector('[data-compose-message]');
    const values = Object.fromEntries(new FormData(composeForm).entries());
    button.disabled = true;
    notice.hidden = true;
    try {
      const result = await api('/api/conversations', { method: 'POST', body: values });
      selectedId = result.conversation_id;
      await refresh(false);
      composeForm.reset();
      composeFields();
    } catch (error) {
      notice.textContent = error.message;
      notice.classList.add('error');
      notice.hidden = false;
    } finally {
      button.disabled = false;
    }
  });

  conversationList.addEventListener('click', (event) => {
    const button = event.target.closest('[data-conversation-id]');
    if (button) loadMessages(button.dataset.conversationId);
  });

  const bodyInput = sendForm.elements.body;
  bodyInput.addEventListener('input', () => {
    document.querySelector('[data-message-count]').textContent = `${bodyInput.value.length.toLocaleString('en')} / 4,000`;
  });
  sendForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!selectedId) return;
    const button = sendForm.querySelector('button[type="submit"]');
    const notice = sendForm.querySelector('[data-message-error]');
    button.disabled = true;
    notice.hidden = true;
    try {
      await api(`/api/conversations/${encodeURIComponent(selectedId)}/messages`, {
        method: 'POST',
        body: { body: bodyInput.value }
      });
      bodyInput.value = '';
      document.querySelector('[data-message-count]').textContent = '0 / 4,000';
      await refresh(true);
    } catch (error) {
      notice.textContent = error.message;
      notice.classList.add('error');
      notice.hidden = false;
    } finally {
      button.disabled = false;
    }
  });

  const source = new EventSource('/api/live/events');
  source.addEventListener('live-update', (event) => {
    if (JSON.parse(event.data).resource === 'messages') refresh(true);
  });
  source.onerror = () => { status.textContent = 'Reconnecting; automatic message refresh is active.'; };
  refresh(false).then(() => {
    pollTimer = window.setInterval(() => {
      if (!document.hidden) refresh(true);
    }, 8000);
  });
  window.addEventListener('pagehide', () => {
    source.close();
    window.clearInterval(pollTimer);
  }, { once: true });

  const logoutButton = document.getElementById('logout-button');
  logoutButton?.addEventListener('click', async () => {
    logoutButton.disabled = true;
    try {
      await api('/api/auth/logout', { method: 'POST', body: '{}' });
    } finally {
      window.location.assign('/login');
    }
  });
})();
