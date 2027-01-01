import { apiFetch, initApp, renderSkeletons, renderSeriesCard, escapeHtml, showToast } from './app.js';

function renderPaginationBar(container, pg, onPageSelect) {
  if (!container) return;
  const totalPages = Number(pg?.total_pages || 0);
  const cur = Number(pg?.page || 1);

  if (totalPages <= 1) {
    container.innerHTML = '';
    return;
  }

  const pages = [];
  if (totalPages <= 5) {
    for (let i = 1; i <= totalPages; i += 1) pages.push(i);
  } else {
    pages.push(1);
    if (cur > 3) pages.push('...');
    const start = Math.max(2, cur - 1);
    const end = Math.min(totalPages - 1, cur + 1);
    for (let i = start; i <= end; i += 1) pages.push(i);
    if (cur < totalPages - 2) pages.push('...');
    pages.push(totalPages);
  }

  const numsHtml = pages
    .map((p) =>
      p === '...'
        ? '<span style="color:var(--text-muted);padding:0 4px;">…</span>'
        : `<button type="button" class="pg-num ${p === cur ? 'active' : ''}" data-pg="${p}">${p}</button>`
    )
    .join('');

  container.innerHTML = `
    <div class="pagination-dock">
      <button type="button" class="pg-num" data-pg="${cur - 1}" ${cur <= 1 ? 'disabled' : ''}>‹ Prev</button>
      ${numsHtml}
      <button type="button" class="pg-num" data-pg="${cur + 1}" ${cur >= totalPages ? 'disabled' : ''}>Next ›</button>
    </div>
  `;

  container.querySelectorAll('[data-pg]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = Number.parseInt(btn.dataset.pg, 10);
      if (Number.isFinite(target) && target >= 1 && target <= totalPages && target !== cur) {
        onPageSelect(target);
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    });
  });
}

export async function initHomePage() {
  const featSection = document.getElementById('featured-section');
  const featGrid = document.getElementById('featured-series-grid');
  const latestGrid = document.getElementById('latest-series-grid');
  const feedTabs = document.getElementById('home-feed-tabs');
  const homePagination = document.getElementById('home-pagination');

  let currentFeed = 'newest';
  let currentPage = 1;
  const hasSsrGrid = latestGrid?.dataset.ssr === '1' && latestGrid.children.length > 0;

  function buildFeedUrl(feed, page) {
    let url = `/api/series?limit=24&page=${page}&sort=newest`;
    if (feed === 'popular') {
      url = `/api/series?limit=24&page=${page}&sort=popular`;
    } else if (String(feed).startsWith('ott:')) {
      const ottName = feed.slice(4);
      url = `/api/series?limit=24&page=${page}&ott=${encodeURIComponent(ottName)}&sort=newest`;
    }
    return url;
  }

  async function loadHomeFeed(feed = currentFeed, page = currentPage) {
    currentFeed = feed;
    currentPage = page;
    if (!latestGrid) return;
    latestGrid.innerHTML = renderSkeletons(8);

    try {
      const res = await apiFetch(buildFeedUrl(feed, page));
      const list = res.series || [];
      latestGrid.innerHTML = list.length
        ? list.map((s, idx) => renderSeriesCard(s, idx)).join('')
        : '<div class="empty-state" style="grid-column:1/-1;">No web series found in this section yet.</div>';

      renderPaginationBar(homePagination, res.pagination, (nextPage) => {
        loadHomeFeed(currentFeed, nextPage);
      });
    } catch (err) {
      latestGrid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">${escapeHtml(err.message)}</div>`;
    }
  }

  feedTabs?.addEventListener('click', (e) => {
    const btn = e.target.closest('.pill-btn');
    if (!btn) return;
    feedTabs.querySelectorAll('.pill-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    loadHomeFeed(btn.dataset.feed, 1);
  });

  if (latestGrid && !hasSsrGrid) latestGrid.innerHTML = renderSkeletons(8);

  try {
    const [, featRes, latestRes] = await Promise.all([
      initApp(),
      apiFetch('/api/series?featured=true&limit=8').catch(() => ({ series: [] })),
      apiFetch('/api/series?limit=24&page=1&sort=newest'),
    ]);

    if (featGrid && featSection) {
      const featList = featRes.series || [];
      if (featList.length > 0) {
        featSection.classList.remove('hidden');
        featGrid.innerHTML = featList.map((s, idx) => renderSeriesCard(s, idx)).join('');
      } else {
        featSection.classList.add('hidden');
      }
    }

    if (latestGrid) {
      const list = latestRes.series || [];
      if (!hasSsrGrid || list.length > 0) {
        latestGrid.innerHTML = list.length
          ? list.map((s, idx) => renderSeriesCard(s, idx)).join('')
          : '<div class="empty-state" style="grid-column:1/-1;">No web series uploaded yet.</div>';
      }
      renderPaginationBar(homePagination, latestRes.pagination, (nextPage) => {
        loadHomeFeed(currentFeed, nextPage);
      });
    }
  } catch (err) {
    if (!hasSsrGrid) showToast(err.message, 'error');
  }
}

export async function initBrowsePage() {
  const grid = document.getElementById('videos-grid');
  const searchInput = document.getElementById('filter-q');
  const catSelect = document.getElementById('filter-category');
  const ottSelect = document.getElementById('filter-ott');
  const sortSelect = document.getElementById('filter-sort');
  const paginationEl = document.getElementById('videos-pagination');

  const params = new URLSearchParams(window.location.search);
  let page = Number.parseInt(params.get('page') || '1', 10) || 1;
  if (searchInput) searchInput.value = params.get('q') || '';
  if (ottSelect) ottSelect.value = params.get('ott') || '';
  if (sortSelect) sortSelect.value = params.get('sort') || 'newest';

  function buildUrl() {
    const qs = new URLSearchParams();
    qs.set('page', String(page));
    qs.set('limit', '24');
    const qVal = searchInput?.value.trim() || params.get('q') || '';
    const catVal = catSelect?.value || params.get('category') || '';
    const ottVal = ottSelect?.value || params.get('ott') || '';
    const sortVal = sortSelect?.value || params.get('sort') || 'newest';
    if (qVal) qs.set('q', qVal);
    if (catVal) qs.set('category', catVal);
    if (ottVal) qs.set('ott', ottVal);
    if (sortVal) qs.set('sort', sortVal);
    if (params.get('tag')) qs.set('tag', params.get('tag'));
    return `/api/series?${qs.toString()}`;
  }

  async function loadSeries() {
    grid.innerHTML = renderSkeletons(8);
    try {
      const res = await apiFetch(buildUrl());
      const list = res.series || [];
      grid.innerHTML = list.length
        ? list.map((s, idx) => renderSeriesCard(s, idx)).join('')
        : '<div class="empty-state" style="grid-column:1/-1;">No web series match your filters.</div>';

      renderPaginationBar(paginationEl, res.pagination, (nextPage) => {
        page = nextPage;
        loadSeries();
      });
    } catch (err) {
      grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">${escapeHtml(err.message)}</div>`;
    }
  }

  document.getElementById('filter-apply-btn')?.addEventListener('click', () => { page = 1; loadSeries(); });
  searchInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); page = 1; loadSeries(); }
  });

  grid.innerHTML = renderSkeletons(8);

  const [, catRes, firstRes] = await Promise.all([
    initApp(),
    apiFetch('/api/categories').catch(() => ({ categories: [] })),
    apiFetch(buildUrl()).catch((err) => ({ _err: err.message })),
  ]);

  if (catSelect) {
    catSelect.innerHTML =
      '<option value="">All Categories</option>' +
      (catRes.categories || [])
        .map((c) => `<option value="${escapeHtml(c.slug)}">${escapeHtml(c.name)}</option>`)
        .join('');
    catSelect.value = params.get('category') || '';
  }

  if (firstRes._err) {
    grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">${escapeHtml(firstRes._err)}</div>`;
  } else {
    const list = firstRes.series || [];
    grid.innerHTML = list.length
      ? list.map((s, idx) => renderSeriesCard(s, idx)).join('')
      : '<div class="empty-state" style="grid-column:1/-1;">No web series match your filters.</div>';
    renderPaginationBar(paginationEl, firstRes.pagination, (nextPage) => {
      page = nextPage;
      loadSeries();
    });
  }
}

export async function initCategoriesPage() {
  const grid = document.getElementById('categories-grid');
  try {
    const [, res] = await Promise.all([initApp(), apiFetch('/api/categories')]);
    const cats = res.categories || [];
    grid.innerHTML = cats.length
      ? cats
          .map(
            (c) => `
          <a href="/videos?category=${encodeURIComponent(c.slug)}" class="card" style="display:flex;flex-direction:column;gap:8px;">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
              <h2 style="font-size:1rem;">${escapeHtml(c.name)}</h2>
              <span class="badge ${c.is_ott_network ? 'badge-ott' : 'badge-free'}">${c.is_ott_network ? 'OTT' : 'Genre'}</span>
            </div>
            <p style="color:var(--text-secondary);font-size:0.84rem;">${escapeHtml(c.description || `Watch ${c.name} full episodes free on UncutMoza.`)}</p>
            <span style="color:var(--accent-bright);font-size:0.82rem;font-weight:700;margin-top:auto;">${c.series_count} series →</span>
          </a>
        `
          )
          .join('')
      : '<div class="empty-state" style="grid-column:1/-1;">No categories configured yet.</div>';
  } catch (err) {
    showToast(err.message, 'error');
  }
}
