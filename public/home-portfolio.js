(() => {
  const root = document.querySelector('[data-home-portfolio]');
  if (!root) return;

  const projectsList = root.querySelector('[data-home-projects]');
  const fundingList = root.querySelector('[data-home-funding]');
  const liveState = root.querySelector('[data-home-live-state]');
  const dashboardGrid = root.querySelector('[data-home-dashboard-grid]');
  const dashboardPanels = Array.from(root.querySelectorAll('[data-dashboard-panel]'));
  const dashboardButtons = Array.from(document.querySelectorAll('[data-dashboard-view]'));
  let refreshTimer;
  let pollingTimer;

  function setDashboardView(view) {
    if (!dashboardGrid || !['projects', 'funding', 'both'].includes(view)) return;
    dashboardGrid.dataset.view = view;
    dashboardPanels.forEach((panel) => {
      panel.hidden = view !== 'both' && panel.dataset.dashboardPanel !== view;
    });
    dashboardButtons.forEach((button) => {
      const selected = button.dataset.dashboardView === view;
      button.classList.toggle('selected', selected);
      button.setAttribute('aria-pressed', String(selected));
    });
  }

  dashboardButtons.forEach((button) => {
    button.addEventListener('click', () => setDashboardView(button.dataset.dashboardView));
  });
  setDashboardView(dashboardGrid ? dashboardGrid.dataset.view : 'both');

  const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[character]));

  const formatDate = (value) => {
    if (!value) return 'Rolling deadline';
    const date = new Date(`${value}T00:00:00`);
    return Number.isNaN(date.getTime())
      ? escapeHtml(value)
      : `Deadline ${escapeHtml(date.toLocaleDateString('en', { year: 'numeric', month: 'short', day: 'numeric' }))}`;
  };

  function renderPortfolio(data) {
    const projects = data.projects || [];
    const opportunities = data.fundingOpportunities || [];
    projectsList.innerHTML = projects.length
      ? projects.map((project) => `
        <a class="home-portfolio-card" href="/projects?project_id=${encodeURIComponent(project.id)}">
          <span class="home-portfolio-tag">${escapeHtml(project.stage)}</span>
          <strong>${escapeHtml(project.title)}</strong>
          <span>${escapeHtml(project.country)} · ${escapeHtml(project.sector)}</span>
          <small>${escapeHtml(project.description || 'Project details are being prepared.')}</small>
        </a>`).join('')
      : '<div class="platform-empty compact-empty"><h3>No published projects yet</h3><p>New projects will appear here when they are published.</p></div>';
    fundingList.innerHTML = opportunities.length
      ? opportunities.map((opportunity) => `
        <a class="home-portfolio-card" href="/opportunities">
          <span class="home-portfolio-tag">${escapeHtml(opportunity.category)} · ${escapeHtml(opportunity.opportunity_type)}</span>
          <strong>${escapeHtml(opportunity.title)}</strong>
          <span>${escapeHtml(opportunity.organization)} · ${escapeHtml(opportunity.country)}</span>
          <small>${escapeHtml(opportunity.budget_range || 'Funding amount not specified')} · ${formatDate(opportunity.deadline)}</small>
        </a>`).join('')
      : '<div class="platform-empty compact-empty"><h3>No published funding offers yet</h3><p>Approved opportunities will appear here.</p></div>';
  }

  async function refreshPortfolio() {
    const response = await fetch('/api/home/portfolio', { cache: 'no-store' });
    const data = await response.json().catch(() => ({}));
    if (response.status === 401) {
      window.location.assign('/login');
      return;
    }
    if (!response.ok) throw new Error(data.error || `Home data refresh failed (HTTP ${response.status}).`);
    renderPortfolio(data);
  }

  function refreshAfterUpdate() {
    window.clearTimeout(refreshTimer);
    refreshTimer = window.setTimeout(() => {
      refreshPortfolio().catch((error) => {
        console.warn('Home portfolio refresh failed:', error.message);
        liveState.textContent = 'Live refresh unavailable; retrying…';
      });
    }, 200);
  }

  const source = new EventSource('/api/live/events');
  source.addEventListener('live-connection', (event) => {
    const { connected } = JSON.parse(event.data);
    liveState.textContent = connected
      ? 'Live updates connected'
      : 'Live updates reconnecting; 15-second refresh is active';
  });
  source.addEventListener('live-update', (event) => {
    const { resource } = JSON.parse(event.data);
    if (resource === 'projects' || resource === 'sponsors') refreshAfterUpdate();
  });
  source.onerror = () => {
    liveState.textContent = 'Live updates reconnecting; 15-second refresh is active';
  };

  pollingTimer = window.setInterval(() => {
    if (!document.hidden) refreshAfterUpdate();
  }, 15000);
  refreshPortfolio().catch((error) => {
    console.warn('Home portfolio refresh failed:', error.message);
    liveState.textContent = 'Live refresh unavailable; retrying…';
  });
  window.addEventListener('pagehide', () => {
    source.close();
    window.clearInterval(pollingTimer);
    window.clearTimeout(refreshTimer);
  }, { once: true });
})();
