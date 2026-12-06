(() => {
  const root = document.querySelector('[data-landing-portfolio]');
  if (!root) return;

  const projectsList = root.querySelector('[data-landing-projects]');
  const fundingList = root.querySelector('[data-landing-funding]');
  const liveState = root.querySelector('[data-landing-live-state]');
  const dashboardGrid = root.querySelector('[data-landing-dashboard-grid]');
  const dashboardPanels = Array.from(root.querySelectorAll('[data-dashboard-panel]'));
  const viewButtons = Array.from(document.querySelectorAll('[data-landing-view]'));
  const categoryButtons = Array.from(document.querySelectorAll('[data-landing-category]'));
  let currentView = 'both';
  let currentCategory = 'all';
  let hasLoaded = false;
  let refreshing = false;

  const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[character]));

  function setView(view) {
    if (!['projects', 'funding', 'both'].includes(view)) return;
    currentView = view;
    dashboardGrid.dataset.view = view;
    dashboardPanels.forEach((panel) => {
      panel.hidden = view !== 'both' && panel.dataset.dashboardPanel !== view;
    });
    viewButtons.forEach((button) => {
      const selected = button.dataset.landingView === view;
      button.classList.toggle('selected', selected);
      button.setAttribute('aria-pressed', String(selected));
    });
  }

  function applyCategoryFilter() {
    root.querySelectorAll('[data-landing-record]').forEach((card) => {
      const categories = (card.dataset.categories || '').toLowerCase();
      card.hidden = currentCategory !== 'all' && !categories.includes(currentCategory);
    });
    categoryButtons.forEach((button) => {
      const selected = button.dataset.landingCategory === currentCategory;
      button.classList.toggle('selected', selected);
      button.setAttribute('aria-pressed', String(selected));
    });
  }

  viewButtons.forEach((button) => {
    button.addEventListener('click', () => setView(button.dataset.landingView));
  });
  categoryButtons.forEach((button) => {
    button.addEventListener('click', () => {
      currentCategory = button.dataset.landingCategory;
      applyCategoryFilter();
    });
  });
  setView(currentView);
  applyCategoryFilter();

  function formatDate(value) {
    if (!value) return 'No deadline listed';
    const date = new Date(`${value}T00:00:00`);
    return Number.isNaN(date.getTime())
      ? escapeHtml(value)
      : `Deadline ${escapeHtml(date.toLocaleDateString('en', { year: 'numeric', month: 'short', day: 'numeric' }))}`;
  }

  function formatBudget(project) {
    const amount = Number(project.budget_usd);
    return Number.isFinite(amount) && amount > 0
      ? `Estimated budget: $${escapeHtml(amount.toLocaleString('en-US'))}`
      : 'Budget not listed';
  }

  function renderProjects(projects) {
    if (!projects.length) {
      projectsList.innerHTML = '<div class="landing-empty-state"><strong>No published projects yet</strong><p>New projects will appear here after they have been reviewed and published.</p></div>';
      return;
    }
    projectsList.innerHTML = projects.map((project) => {
      const category = project.primary_category || project.sector || 'Community project';
      const location = [project.country, project.sector, project.stage].filter(Boolean).join(' · ');
      return `
        <article class="landing-record-card" data-landing-record data-categories="${escapeHtml(`${project.primary_category || ''} ${project.sector || ''}`)}">
          <span class="landing-record-tag">${escapeHtml(category)}</span>
          <h4>${escapeHtml(project.title)}</h4>
          <span class="landing-record-meta">${escapeHtml(location || 'Location details available after sign in')}</span>
          <p class="landing-record-description">${escapeHtml(project.description || 'Project details are being prepared.')}</p>
          <span class="landing-record-meta">${formatBudget(project)}${project.beneficiaries ? ` · ${escapeHtml(Number(project.beneficiaries).toLocaleString('en'))} beneficiaries` : ''}</span>
          <a class="landing-record-action" href="/login">Sign in to explore this project <span aria-hidden="true">→</span></a>
        </article>`;
    }).join('');
  }

  function renderFundingOffers(opportunities) {
    if (!opportunities.length) {
      fundingList.innerHTML = '<div class="landing-empty-state"><strong>No published funding offers yet</strong><p>Approved grants and partnership opportunities will appear here.</p></div>';
      return;
    }
    fundingList.innerHTML = opportunities.map((opportunity) => {
      const category = [opportunity.category, opportunity.opportunity_type].filter(Boolean).join(' · ') || 'Funding offer';
      const location = [opportunity.organization, opportunity.country].filter(Boolean).join(' · ');
      return `
        <article class="landing-record-card" data-landing-record data-categories="${escapeHtml(`${opportunity.category || ''} ${opportunity.opportunity_type || ''}`)}">
          <span class="landing-record-tag">${escapeHtml(category)}</span>
          <h4>${escapeHtml(opportunity.title)}</h4>
          <span class="landing-record-meta">${escapeHtml(location || 'Partner details available after sign in')}</span>
          <p class="landing-record-description">${escapeHtml(opportunity.description || 'Sign in to review the eligibility and application details.')}</p>
          <span class="landing-record-meta">${escapeHtml(opportunity.budget_range || 'Funding amount not specified')} · ${formatDate(opportunity.deadline)}</span>
          <a class="landing-record-action" href="/login">Sign in to explore this offer <span aria-hidden="true">→</span></a>
        </article>`;
    }).join('');
  }

  function setCount(name, value) {
    const element = root.querySelector(`[data-landing-count="${name}"]`);
    if (element) element.textContent = Number(value || 0).toLocaleString('en');
  }

  function renderPortfolio(data) {
    const projects = Array.isArray(data.projects) ? data.projects : [];
    const opportunities = Array.isArray(data.fundingOpportunities) ? data.fundingOpportunities : [];
    const projectCount = Number(data.projectCount || 0);
    const fundingCount = Number(data.fundingOpportunityCount || 0);
    renderProjects(projects);
    renderFundingOffers(opportunities);
    setCount('all', projectCount + fundingCount);
    setCount('projects', projectCount);
    setCount('funding', fundingCount);
    root.querySelector('[data-landing-stat="projects"]').textContent = projectCount.toLocaleString('en');
    root.querySelector('[data-landing-stat="funding"]').textContent = fundingCount.toLocaleString('en');
    const locations = new Set(
      projects.concat(opportunities).map((item) => item.country).filter(Boolean)
    );
    root.querySelector('[data-landing-stat="locations"]').textContent = locations.size.toLocaleString('en');
    applyCategoryFilter();
    setView(currentView);
    hasLoaded = true;
    liveState.textContent = `Updated ${new Date().toLocaleTimeString('en', { hour: 'numeric', minute: '2-digit' })} · refreshes every 15 seconds`;
  }

  function showUnavailableMessage() {
    const message = '<div class="landing-empty-state"><strong>Published listings are unavailable right now</strong><p>Please try again shortly. The dashboard will keep checking for updates.</p></div>';
    projectsList.innerHTML = message;
    fundingList.innerHTML = message;
  }

  async function refreshPortfolio() {
    if (refreshing) return;
    refreshing = true;
    try {
      const response = await fetch('/api/public/portfolio', { cache: 'no-store' });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || `Portfolio request failed (HTTP ${response.status}).`);
      renderPortfolio(data);
    } finally {
      refreshing = false;
    }
  }

  function reportRefreshError(error) {
    console.warn('Public portfolio refresh failed:', error.message);
    liveState.textContent = 'Listings could not be refreshed; retrying in 15 seconds.';
    if (!hasLoaded) showUnavailableMessage();
  }

  refreshPortfolio().catch(reportRefreshError);
  const pollingTimer = window.setInterval(() => {
    if (!document.hidden) refreshPortfolio().catch(reportRefreshError);
  }, 15000);
  window.addEventListener('pagehide', () => window.clearInterval(pollingTimer), { once: true });
})();
