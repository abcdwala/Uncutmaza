const API_BASE = window.UM_API_BASE || '';

const STORAGE_KEYS = {
  ACCESS: 'um_admin_token',
  REFRESH: 'um_admin_refresh',
  AGE_OK: 'um_age_verified_18',
  CFG_CACHE: 'um_public_cfg_v1',
  CAT_CACHE: 'um_categories_cache_v1',
};

window.__umThumbFit = function (img) {
  try {
    if (img.naturalHeight > img.naturalWidth * 1.1) {
      img.classList.add('is-portrait');
    }
  } catch {}
};

window.__umThumbErr = function (img, origUrl, refOrigin) {
  try {
    if (img.dataset.proxied === '1') {
      img.src = '/assets/images/og-cover.svg';
      return;
    }
    img.dataset.proxied = '1';
    img.src = `/api/media/thumb?u=${encodeURIComponent(origUrl)}&r=${encodeURIComponent(refOrigin || '')}`;
  } catch {}
};

export function getToken() {
  return localStorage.getItem(STORAGE_KEYS.ACCESS) || '';
}

export function getRefreshToken() {
  return localStorage.getItem(STORAGE_KEYS.REFRESH) || '';
}

export function saveSession(session) {
  if (session?.access_token) localStorage.setItem(STORAGE_KEYS.ACCESS, session.access_token);
  if (session?.refresh_token) localStorage.setItem(STORAGE_KEYS.REFRESH, session.refresh_token);
}

export function clearSession() {
  localStorage.removeItem(STORAGE_KEYS.ACCESS);
  localStorage.removeItem(STORAGE_KEYS.REFRESH);
}

export function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function formatDuration(seconds) {
  const s = Number(seconds || 0);
  if (!s) return 'Full HD';
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function formatViewsCompact(n) {
  const num = Number(n || 0);
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  if (num >= 1_000) return `${(num / 1_000).toFixed(1).replace(/\.0$/, '')}K`;
  return String(num);
}

export function formatDate(iso) {
  if (!iso) return 'N/A';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'N/A';
  return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

export function showToast(message, type = 'info') {
  let container = document.getElementById('toast-container');
  if (!container) {
    container = document.createElement('div');
    container.id = 'toast-container';
    container.className = 'toast-container';
    document.body.appendChild(container);
  }
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => el.remove(), 4200);
}

async function tryRefreshSession() {
  const refresh = getRefreshToken();
  if (!refresh) return false;
  try {
    const res = await fetch(`${API_BASE}/api/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token: refresh }),
    });
    const data = await res.json();
    if (res.ok && data.session?.access_token) {
      saveSession(data.session);
      return true;
    }
  } catch {}
  clearSession();
  return false;
}

export async function apiFetch(path, options = {}) {
  const headers = new Headers(options.headers || {});
  const token = getToken();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (!(options.body instanceof FormData) && options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  let res = await fetch(`${API_BASE}${path}`, { ...options, headers });

  if (res.status === 401 && getRefreshToken() && !options._retried) {
    const refreshed = await tryRefreshSession();
    if (refreshed) {
      return apiFetch(path, { ...options, _retried: true });
    }
  }

  const data = await res.json().catch(() => ({ ok: false, error: 'Invalid server response' }));
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.status = res.status;
    err.code = data.code;
    throw err;
  }
  return data;
}

export function renderSeriesCard(s, idx = 99) {
  const epCount = Number(s.episodes_count || 1);
  const brLabel = epCount > 1 ? `EP 1-${epCount}` : formatDuration(s.duration_seconds);
  const ottLabel = s.ott_network || '';
  const catName = s.category?.name || ottLabel || 'UncutMoza';
  const safeThumb = escapeHtml(s.thumbnail_url || '/assets/images/og-cover.svg');
  const safeOrigin = escapeHtml(s.source_origin || '');
  const eagerAttr = idx < 4 ? 'loading="eager" fetchpriority="high"' : 'loading="lazy"';
  const altText = `${s.title} - ${catName} Uncut Web Series | UncutMoza`;

  return `
    <a class="video-card" href="/watch?v=${encodeURIComponent(s.slug || s.id)}">
      <div class="video-thumb-wrap">
        <img
          class="video-thumb"
          src="${safeThumb}"
          alt="${escapeHtml(altText)}"
          ${eagerAttr}
          decoding="async"
          onload="window.__umThumbFit(this)"
          onerror="window.__umThumbErr(this,'${safeThumb.replace(/'/g, '%27')}','${safeOrigin.replace(/'/g, '%27')}')"
        />
        ${ottLabel ? `<span class="badge badge-ott video-badge-tl">${escapeHtml(ottLabel)}</span>` : ''}
        <span class="video-badge-br">${escapeHtml(brLabel)}</span>
      </div>
      <div class="video-body">
        <div class="video-title">${escapeHtml(s.title)}</div>
        <div class="video-meta">
          <span>👁 ${formatViewsCompact(s.views_count)}</span>
          <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(catName)}</span>
        </div>
      </div>
    </a>
  `;
}

export function renderSkeletons(count = 8) {
  return Array.from({ length: count })
    .map(
      () => `
      <div class="skeleton-card">
        <div class="skeleton skeleton-thumb"></div>
        <div class="skeleton skeleton-line"></div>
        <div class="skeleton skeleton-line short"></div>
      </div>
    `
    )
    .join('');
}

function mountAdHtml(container, rawHtml) {
  if (!container || !rawHtml || !String(rawHtml).trim()) return;
  container.classList.remove('hidden');
  container.innerHTML = '';

  const temp = document.createElement('div');
  temp.innerHTML = String(rawHtml);

  const nodes = Array.from(temp.childNodes);
  for (const node of nodes) {
    if (node.nodeName === 'SCRIPT') {
      const s = document.createElement('script');
      for (const attr of Array.from(node.attributes || [])) {
        s.setAttribute(attr.name, attr.value);
      }
      if (node.textContent) s.textContent = node.textContent;
      container.appendChild(s);
    } else {
      const clone = node.cloneNode(true);
      const innerScripts = clone.querySelectorAll ? Array.from(clone.querySelectorAll('script')) : [];
      for (const oldScript of innerScripts) {
        const freshScript = document.createElement('script');
        for (const attr of Array.from(oldScript.attributes || [])) {
          freshScript.setAttribute(attr.name, attr.value);
        }
        if (oldScript.textContent) freshScript.textContent = oldScript.textContent;
        oldScript.parentNode.replaceChild(freshScript, oldScript);
      }
      container.appendChild(clone);
    }
  }
}

function isRoute(currentPath, slug) {
  const clean = currentPath.replace(/\/+$/, '') || '/';
  if (slug === 'index') return clean === '/' || clean === '/index' || clean === '/index.html';
  return clean === `/${slug}` || clean === `/${slug}.html`;
}

let cachedCategoriesList = null;

function renderDrawerCategories(cats, query = '') {
  const listEl = document.getElementById('cat-drawer-list');
  if (!listEl) return;
  const q = query.trim().toLowerCase();
  const filtered = (cats || []).filter((c) => {
    if (!q) return true;
    return String(c.name || '').toLowerCase().includes(q) || String(c.slug || '').toLowerCase().includes(q);
  });

  if (!filtered.length) {
    listEl.innerHTML = '<div style="text-align:center;padding:20px;color:var(--text-secondary);font-size:0.86rem;">No matching categories.</div>';
    return;
  }

  listEl.innerHTML = filtered
    .map(
      (c) => `
      <a href="/videos?category=${encodeURIComponent(c.slug)}" class="cat-drawer-item">
        <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
          ${c.is_ott_network ? '📺 ' : '🎬 '}${escapeHtml(c.name)}
        </span>
        <span class="cat-drawer-count">${Number(c.series_count || 0)}</span>
      </a>
    `
    )
    .join('');
}

async function fetchCategoriesForDrawer() {
  if (cachedCategoriesList) return cachedCategoriesList;
  try {
    const raw = sessionStorage.getItem(STORAGE_KEYS.CAT_CACHE);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed?.ts && Date.now() - parsed.ts < 60_000 && Array.isArray(parsed.categories)) {
        cachedCategoriesList = parsed.categories;
        return cachedCategoriesList;
      }
    }
  } catch {}

  const res = await apiFetch('/api/categories');
  cachedCategoriesList = res.categories || [];
  try {
    sessionStorage.setItem(STORAGE_KEYS.CAT_CACHE, JSON.stringify({ ts: Date.now(), categories: cachedCategoriesList }));
  } catch {}
  return cachedCategoriesList;
}

function setupCategorySlideDrawer() {
  if (!document.getElementById('cat-drawer')) {
    const backdrop = document.createElement('div');
    backdrop.id = 'cat-drawer-backdrop';
    backdrop.className = 'cat-drawer-backdrop';

    const drawer = document.createElement('aside');
    drawer.id = 'cat-drawer';
    drawer.className = 'cat-drawer';
    drawer.setAttribute('aria-label', 'Categories and OTT Networks');
    drawer.innerHTML = `
      <div class="cat-drawer-head">
        <div class="cat-drawer-title">🗂️ Categories &amp; OTT</div>
        <button type="button" id="close-cat-drawer-btn" class="cat-drawer-close" aria-label="Close">✕</button>
      </div>
      <div class="cat-drawer-search-wrap">
        <input type="search" id="cat-drawer-search" class="cat-drawer-search" placeholder="Search Ullu, PrimeShots, Hindi..." aria-label="Search categories" />
      </div>
      <div class="cat-drawer-quick">
        <a href="/videos" class="cat-quick-link">🎬 All Series</a>
        <a href="/videos?ott=Ullu" class="cat-quick-link">🔥 Ullu Series</a>
        <a href="/videos?ott=PrimeShots" class="cat-quick-link">💥 PrimeShots</a>
        <a href="/videos?sort=popular" class="cat-quick-link">⭐ Most Viewed</a>
      </div>
      <div class="cat-drawer-list" id="cat-drawer-list">
        <div style="text-align:center;padding:24px;color:var(--text-secondary);font-size:0.86rem;">Loading...</div>
      </div>
    `;

    document.body.appendChild(backdrop);
    document.body.appendChild(drawer);
  }

  const triggerBtn = document.getElementById('open-cat-drawer-btn');
  const closeBtn = document.getElementById('close-cat-drawer-btn');
  const backdrop = document.getElementById('cat-drawer-backdrop');
  const drawer = document.getElementById('cat-drawer');
  const searchInp = document.getElementById('cat-drawer-search');

  const openDrawer = async () => {
    drawer?.classList.add('open');
    backdrop?.classList.add('open');
    triggerBtn?.setAttribute('aria-expanded', 'true');
    try {
      const cats = await fetchCategoriesForDrawer();
      renderDrawerCategories(cats, searchInp?.value || '');
    } catch {
      const listEl = document.getElementById('cat-drawer-list');
      if (listEl) listEl.innerHTML = '<div style="padding:16px;color:var(--text-secondary);">Failed to load categories.</div>';
    }
  };

  const closeDrawer = () => {
    drawer?.classList.remove('open');
    backdrop?.classList.remove('open');
    triggerBtn?.setAttribute('aria-expanded', 'false');
  };

  triggerBtn?.addEventListener('click', openDrawer);
  closeBtn?.addEventListener('click', closeDrawer);
  backdrop?.addEventListener('click', closeDrawer);
  searchInp?.addEventListener('input', () => {
    if (cachedCategoriesList) renderDrawerCategories(cachedCategoriesList, searchInp.value);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && drawer?.classList.contains('open')) closeDrawer();
  });

  fetchCategoriesForDrawer()
    .then((cats) => renderDrawerCategories(cats, searchInp?.value || ''))
    .catch(() => {});
}

export function renderNavbarAndFooter() {
  const currentPath = window.location.pathname;
  const header = document.getElementById('site-header');
  if (header) {
    header.innerHTML = `
      <div id="announcement-slot"></div>
      <nav class="navbar">
        <div class="container navbar-inner">
          <a href="/" class="brand-logo" aria-label="UncutMoza Home">
            <img src="/assets/images/logo.svg" alt="UncutMoza" />
          </a>
          <button type="button" class="cat-drawer-trigger" id="open-cat-drawer-btn" aria-label="Browse Categories" aria-expanded="false">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M4 6h16M4 12h16M4 18h11"/></svg>
            <span>Categories</span>
          </button>
          <div class="nav-links">
            <a href="/" class="nav-link ${isRoute(currentPath, 'index') ? 'active' : ''}">Home</a>
            <a href="/videos" class="nav-link ${isRoute(currentPath, 'videos') ? 'active' : ''}">Web Series</a>
            <a href="/videos?ott=Ullu" class="nav-link">Ullu</a>
            <a href="/videos?ott=PrimeShots" class="nav-link">PrimeShots</a>
            <a href="/categories" class="nav-link ${isRoute(currentPath, 'categories') ? 'active' : ''}">OTT &amp; Genres</a>
            <a href="/content-removal" class="nav-link ${isRoute(currentPath, 'content-removal') ? 'active' : ''}">DMCA</a>
          </div>
          <form class="nav-search" id="nav-search-form" role="search">
            <input type="search" id="nav-search-input" placeholder="Search web series..." aria-label="Search web series" />
            <button type="submit" aria-label="Search">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>
            </button>
          </form>
        </div>
      </nav>
      <div id="ad-slot-header" class="container hidden" style="margin-top:8px;text-align:center;"></div>
    `;

    const searchForm = document.getElementById('nav-search-form');
    if (searchForm) {
      const qParam = new URLSearchParams(window.location.search).get('q');
      const sInp = document.getElementById('nav-search-input');
      if (qParam && sInp) sInp.value = qParam;
      searchForm.addEventListener('submit', (e) => {
        e.preventDefault();
        const q = sInp?.value.trim() || '';
        window.location.href = `/videos?q=${encodeURIComponent(q)}`;
      });
    }

    setupCategorySlideDrawer();
  }

  const bottomNav = document.getElementById('mobile-bottom-nav');
  if (bottomNav) {
    bottomNav.className = 'mobile-bottom-nav';
    bottomNav.innerHTML = `
      <a href="/" class="bottom-nav-item ${isRoute(currentPath, 'index') ? 'active' : ''}">
        <svg viewBox="0 0 24 24"><path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v6H9v6H4a1 1 0 0 1-1-1z"/></svg>
        <span>Home</span>
      </a>
      <a href="/videos" class="bottom-nav-item ${isRoute(currentPath, 'videos') || isRoute(currentPath, 'watch') ? 'active' : ''}">
        <svg viewBox="0 0 24 24"><rect x="2" y="4" width="20" height="16" rx="3"/><path d="m10 9 5 3-5 3z"/></svg>
        <span>Series</span>
      </a>
      <a href="/categories" class="bottom-nav-item ${isRoute(currentPath, 'categories') ? 'active' : ''}">
        <svg viewBox="0 0 24 24"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>
        <span>OTT</span>
      </a>
      <a href="/content-removal" class="bottom-nav-item ${isRoute(currentPath, 'content-removal') || isRoute(currentPath, 'contact') ? 'active' : ''}">
        <svg viewBox="0 0 24 24"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>
        <span>DMCA</span>
      </a>
    `;
  }

  const footer = document.getElementById('site-footer');
  if (footer) {
    footer.className = 'footer';
    footer.innerHTML = `
      <div class="container">
        <div class="footer-grid">
          <div>
            <img src="/assets/images/logo.svg" alt="UncutMoza" style="height:28px;margin-bottom:8px;" />
            <p>UncutMoza — Free HD Desi &amp; Adult Web Series streaming platform for consenting adults (18+). Watch all episodes in one place.</p>
          </div>
          <div class="footer-links">
            <strong style="color:#fff;margin-bottom:4px;">Web Series</strong>
            <a href="/videos">All Web Series</a>
            <a href="/videos?ott=Ullu">Ullu Web Series</a>
            <a href="/videos?ott=PrimeShots">PrimeShots</a>
            <a href="/categories">OTT &amp; Genres</a>
          </div>
          <div class="footer-links">
            <strong style="color:#fff;margin-bottom:4px;">Support &amp; Legal</strong>
            <a href="/contact">Contact &amp; Broken Links</a>
            <a href="/content-removal">DMCA &amp; Content Removal</a>
            <a href="/terms">Terms of Service</a>
            <a href="/privacy">Privacy Policy</a>
          </div>
        </div>
        <div style="margin-top:18px;padding-top:12px;border-top:1px solid rgba(255,255,255,0.08);font-size:0.76rem;">
          &copy; ${new Date().getFullYear()} UncutMoza. All rights reserved. Adults 18+ Only.
        </div>
      </div>
    `;
  }
}

function showAgeGateModal() {
  if (localStorage.getItem(STORAGE_KEYS.AGE_OK) === 'true') return;
  const path = window.location.pathname;
  if (path.includes('privacy') || path.includes('terms') || path.includes('content-removal') || path.includes('admin') || path.includes('login')) {
    return;
  }

  const modal = document.createElement('div');
  modal.className = 'modal-backdrop';
  modal.id = 'age-gate-modal';
  modal.innerHTML = `
    <div class="modal-card">
      <div style="display:flex;align-items:center;gap:10px;margin-bottom:12px;">
        <span class="badge badge-danger">18+ ADULTS ONLY</span>
        <span class="badge badge-ott">UNCUTMOZA</span>
      </div>
      <h2 style="margin-bottom:10px;">Age Confirmation Required</h2>
      <p style="color:var(--text-secondary);font-size:0.9rem;margin-bottom:14px;">
        <strong>UncutMoza</strong> contains mature adult web series intended strictly for consenting adults aged <strong>18 years or older</strong>.
      </p>
      <p style="color:var(--text-secondary);font-size:0.82rem;margin-bottom:18px;">
        By entering, you confirm you are 18+ and agree to our <a href="/terms" style="color:var(--accent-bright);text-decoration:underline;">Terms</a> &amp; <a href="/privacy" style="color:var(--accent-bright);text-decoration:underline;">Privacy Policy</a>.
      </p>
      <div style="display:flex;gap:10px;flex-wrap:wrap;">
        <button id="age-enter-btn" class="btn btn-primary" style="flex:1;">I am 18+ — Enter UncutMoza</button>
        <a href="https://www.google.com" class="btn btn-secondary">Exit</a>
      </div>
    </div>
  `;
  document.body.appendChild(modal);

  document.getElementById('age-enter-btn').addEventListener('click', () => {
    localStorage.setItem(STORAGE_KEYS.AGE_OK, 'true');
    modal.remove();
  });
}

async function getFastPublicConfig() {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEYS.CFG_CACHE);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed?.ts && Date.now() - parsed.ts < 45_000 && parsed.data) {
        return parsed.data;
      }
    }
  } catch {}
  const data = await apiFetch('/api/public/config');
  try {
    sessionStorage.setItem(STORAGE_KEYS.CFG_CACHE, JSON.stringify({ ts: Date.now(), data }));
  } catch {}
  return data;
}

export async function initApp({ checkAdminAuth = false } = {}) {
  renderNavbarAndFooter();

  const authPromise = checkAdminAuth && getToken()
    ? apiFetch('/api/auth/me').catch(() => {
        clearSession();
        return null;
      })
    : Promise.resolve(null);

  const cfgPromise = getFastPublicConfig().catch(() => null);
  const [authData, cfg] = await Promise.all([authPromise, cfgPromise]);

  try {
    const siteCfg = cfg?.settings?.site_config || {};
    const adsCfg = cfg?.settings?.ads_config || {};

    if (siteCfg.age_gate_enabled !== false) {
      showAgeGateModal();
    }

    if (siteCfg.maintenance_mode === true && !authData?.permissions?.is_staff) {
      const slot = document.getElementById('announcement-slot');
      if (slot) {
        slot.innerHTML = `<div class="announcement-bar" style="background:rgba(239,68,68,0.25);">🛠 <strong>Maintenance Mode:</strong> Site upgrades in progress.</div>`;
      }
    } else if (cfg?.announcements && cfg.announcements.length > 0) {
      const a = cfg.announcements[0];
      const slot = document.getElementById('announcement-slot');
      if (slot) {
        slot.innerHTML = `<div class="announcement-bar">📢 <strong>${escapeHtml(a.title)}:</strong> ${escapeHtml(a.message)}</div>`;
      }
    }

    const path = window.location.pathname;
    const isExcludedPage = path.includes('admin') || path.includes('login');
    if (!isExcludedPage && adsCfg.enabled === true) {
      mountAdHtml(document.getElementById('ad-slot-header'), adsCfg.header_banner);
      mountAdHtml(document.getElementById('ad-slot-infeed'), adsCfg.infeed_banner);
      mountAdHtml(document.getElementById('ad-slot-player-top'), adsCfg.player_top_ad);
      mountAdHtml(document.getElementById('ad-slot-player-bottom'), adsCfg.player_bottom_ad);
      mountAdHtml(document.getElementById('ad-slot-download'), adsCfg.download_ad);
      if (adsCfg.global_script) {
        const globalSlot = document.createElement('div');
        globalSlot.id = 'ad-slot-global';
        document.body.appendChild(globalSlot);
        mountAdHtml(globalSlot, adsCfg.global_script);
      }
    }
  } catch {
    showAgeGateModal();
  }

  return authData;
}
