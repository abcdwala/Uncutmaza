import { apiFetch, clearSession, escapeHtml, formatDate, initApp, saveSession, showToast } from './app.js';

let currentTab = 'overview';
let cachedCategories = [];
let cachedSettings = {};

function renderAdminLoginGate() {
  const root = document.getElementById('admin-root');
  if (!root) return;
  root.innerHTML = `
    <div style="max-width:440px;margin:40px auto;">
      <div class="card">
        <span class="badge badge-ott" style="margin-bottom:10px;">ADMIN ACCESS</span>
        <h1 style="font-size:1.45rem;margin-bottom:6px;">UncutMoza Control Room</h1>
        <p style="color:var(--text-secondary);font-size:0.88rem;margin-bottom:18px;">Sign in with your administrator account.</p>
        <form id="inline-admin-login">
          <div class="form-group">
            <label class="form-label" for="adm-email">Email</label>
            <input id="adm-email" type="email" class="form-control" required placeholder="admin@uncutmoza.com" />
          </div>
          <div class="form-group">
            <label class="form-label" for="adm-pass">Password</label>
            <input id="adm-pass" type="password" class="form-control" required placeholder="••••••••" />
          </div>
          <button type="submit" class="btn btn-primary" style="width:100%;">Unlock Control Room</button>
        </form>
      </div>
    </div>
  `;

  document.getElementById('inline-admin-login')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const email = document.getElementById('adm-email').value.trim();
      const password = document.getElementById('adm-pass').value;
      const res = await apiFetch('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      if (!res.permissions?.is_staff) {
        clearSession();
        showToast('Not an admin account.', 'error');
        return;
      }
      saveSession(res.session);
      window.location.reload();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });
}

async function renderOverview(panel) {
  const res = await apiFetch('/api/admin/overview');
  const s = res.stats || {};
  panel.innerHTML = `
    <div class="stats-grid">
      <div class="stat-card"><div class="stat-label">Total Series</div><div class="stat-value">${s.total_series || 0}</div></div>
      <div class="stat-card"><div class="stat-label">Total Views</div><div class="stat-value">${Number(s.total_views || 0).toLocaleString()}</div></div>
      <div class="stat-card"><div class="stat-label">Open Reports</div><div class="stat-value">${s.open_reports || 0}</div></div>
      <div class="stat-card"><div class="stat-label">Ads Status</div><div class="stat-value">${s.ads_enabled ? '🟢 ON' : '🔴 OFF'}</div></div>
    </div>
    <div class="card" style="margin-bottom:18px;">
      <h3 style="margin-bottom:8px;">🔄 Sitemap Auto-Sync Status</h3>
      <p style="color:var(--text-secondary);font-size:0.9rem;">Auto-Sync: <strong>${s.sitemap_enabled ? 'Enabled (Hourly)' : 'Disabled'}</strong></p>
      <p style="color:var(--text-secondary);font-size:0.86rem;margin-top:4px;">Last Result: ${escapeHtml(s.last_sitemap_result || 'Never synced')}</p>
    </div>
    <div class="card">
      <h3 style="margin-bottom:12px;">📜 Recent Activity</h3>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Actor</th><th>Action</th><th>Target</th><th>Time</th></tr></thead>
          <tbody>
            ${(res.recent_logs || []).map((l) => `
              <tr>
                <td>${escapeHtml(l.actor)}</td>
                <td>${escapeHtml(l.action)}</td>
                <td>${escapeHtml(l.target_type)}</td>
                <td>${formatDate(l.created_at)}</td>
              </tr>
            `).join('') || '<tr><td colspan="4">No logs yet.</td></tr>'}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

async function renderSeriesTab(panel) {
  const [catRes, serRes] = await Promise.all([
    apiFetch('/api/admin/categories'),
    apiFetch('/api/admin/series?limit=30'),
  ]);
  cachedCategories = catRes.categories || [];
  let editingId = null;

  panel.innerHTML = `
    <div class="card" style="margin-bottom:20px;">
      <h3 id="series-form-heading" style="margin-bottom:14px;">➕ Add / Edit Web Series (All Episodes in One Place)</h3>
      <form id="admin-series-form">
        <div class="filter-bar">
          <div class="form-group" style="flex:2;min-width:220px;">
            <label class="form-label">Web Series Title *</label>
            <input id="sf-title" class="form-control" required placeholder="e.g. Palang Tod Season 2" />
          </div>
          <div class="form-group" style="flex:1;min-width:160px;">
            <label class="form-label">OTT Network</label>
            <input id="sf-ott" class="form-control" placeholder="Ullu, PrimeShots, Kooku..." />
          </div>
          <div class="form-group" style="flex:1;min-width:160px;">
            <label class="form-label">Category</label>
            <select id="sf-cat" class="form-control">
              <option value="">Auto / Default</option>
              ${cachedCategories.map((c) => `<option value="${c.id}">${escapeHtml(c.name)}</option>`).join('')}
            </select>
          </div>
        </div>

        <div class="filter-bar">
          <div class="form-group" style="flex:2;min-width:220px;">
            <label class="form-label">Thumbnail Poster URL</label>
            <input id="sf-thumb" class="form-control" placeholder="https://..." />
          </div>
          <div class="form-group" style="flex:1;min-width:120px;">
            <label class="form-label">Language</label>
            <input id="sf-lang" class="form-control" value="Hindi" />
          </div>
          <div class="form-group" style="flex:1;min-width:120px;">
            <label class="form-label">Cast</label>
            <input id="sf-cast" class="form-control" placeholder="Actress, Actor..." />
          </div>
        </div>

        <div class="form-group">
          <label class="form-label">Tags (comma separated)</label>
          <input id="sf-tags" class="form-control" placeholder="ullu, hindi webseries, uncut, romance" />
        </div>

        <div class="form-group">
          <label class="form-label">Description</label>
          <textarea id="sf-desc" class="form-control" placeholder="Series plot & episode details..."></textarea>
        </div>

        <div style="margin-bottom:14px;padding:12px;background:var(--bg-secondary);border:1px solid var(--border);border-radius:var(--radius-sm);">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
            <strong style="font-size:0.88rem;">📺 Episodes List</strong>
            <button type="button" id="add-ep-row-btn" class="btn btn-secondary btn-sm">+ Add Episode</button>
          </div>
          <div id="ep-rows-container" style="display:flex;flex-direction:column;gap:8px;"></div>
        </div>

        <div style="display:flex;gap:16px;flex-wrap:wrap;margin-bottom:14px;">
          <label style="display:flex;align-items:center;gap:6px;cursor:pointer;"><input type="checkbox" id="sf-pub" checked /> Published</label>
          <label style="display:flex;align-items:center;gap:6px;cursor:pointer;"><input type="checkbox" id="sf-feat" /> Featured Trending</label>
        </div>

        <div style="display:flex;gap:10px;">
          <button type="submit" class="btn btn-primary">Save Web Series</button>
          <button type="button" id="sf-reset-btn" class="btn btn-secondary">Reset</button>
        </div>
      </form>
    </div>

    <div class="card" style="margin-bottom:20px;">
      <h3 style="margin-bottom:10px;">📦 Bulk JSON Import</h3>
      <textarea id="bulk-json-input" class="form-control" placeholder='[{"title":"Series Name","ott_network":"Ullu","thumbnail_url":"https://...","episodes":[{"label":"Episode 1","streaming_url":"https://..."}]}]'></textarea>
      <button type="button" id="bulk-import-btn" class="btn btn-secondary btn-sm" style="margin-top:10px;">Import Bulk Series</button>
    </div>

    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:12px;">
        <h3>🎬 Published &amp; Draft Web Series (${serRes.pagination?.total || 0})</h3>
        <input id="admin-series-search" type="search" class="form-control" style="max-width:250px;" placeholder="Search series..." />
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Title</th><th>OTT</th><th>Episodes</th><th>Views</th><th>Actions</th></tr></thead>
          <tbody id="admin-series-tbody"></tbody>
        </table>
      </div>
    </div>
  `;

  const epBox = document.getElementById('ep-rows-container');
  function addEpisodeRow(ep = { label: '', streaming_url: '', download_url: '' }) {
    const idx = epBox.children.length + 1;
    const row = document.createElement('div');
    row.style.cssText = 'display:grid;grid-template-columns:1fr 2fr 2fr auto;gap:6px;align-items:center;';
    row.innerHTML = `
      <input class="form-control ep-lbl" placeholder="Episode ${idx}" value="${escapeHtml(ep.label || `Episode ${idx}`)}" />
      <input class="form-control ep-stream" placeholder="Stream URL *" value="${escapeHtml(ep.streaming_url || '')}" />
      <input class="form-control ep-dl" placeholder="Download URL (opt)" value="${escapeHtml(ep.download_url || '')}" />
      <button type="button" class="btn btn-danger btn-sm rm-ep">✕</button>
    `;
    row.querySelector('.rm-ep').addEventListener('click', () => {
      if (epBox.children.length > 1) row.remove();
    });
    epBox.appendChild(row);
  }
  addEpisodeRow();
  document.getElementById('add-ep-row-btn').addEventListener('click', () => addEpisodeRow());

  function resetForm() {
    editingId = null;
    document.getElementById('series-form-heading').textContent = '➕ Add / Edit Web Series (All Episodes in One Place)';
    document.getElementById('admin-series-form').reset();
    document.getElementById('sf-pub').checked = true;
    epBox.innerHTML = '';
    addEpisodeRow();
  }
  document.getElementById('sf-reset-btn').addEventListener('click', resetForm);

  document.getElementById('admin-series-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const episodes = Array.from(epBox.children)
      .map((r, i) => ({
        label: r.querySelector('.ep-lbl').value.trim() || `Episode ${i + 1}`,
        streaming_url: r.querySelector('.ep-stream').value.trim(),
        download_url: r.querySelector('.ep-dl').value.trim(),
      }))
      .filter((ep) => ep.streaming_url);

    if (!episodes.length) {
      showToast('Add at least 1 valid episode streaming URL.', 'error');
      return;
    }

    const payload = {
      title: document.getElementById('sf-title').value.trim(),
      ott_network: document.getElementById('sf-ott').value.trim(),
      category_id: document.getElementById('sf-cat').value || null,
      thumbnail_url: document.getElementById('sf-thumb').value.trim() || '/assets/images/og-cover.svg',
      language: document.getElementById('sf-lang').value.trim() || 'Hindi',
      cast_names: document.getElementById('sf-cast').value.trim(),
      tags: document.getElementById('sf-tags').value.trim(),
      description: document.getElementById('sf-desc').value.trim(),
      episodes,
      streaming_url: episodes[0].streaming_url,
      download_url: episodes[0].download_url,
      is_published: document.getElementById('sf-pub').checked,
      is_featured: document.getElementById('sf-feat').checked,
    };

    try {
      if (editingId) {
        await apiFetch(`/api/admin/series/${editingId}`, { method: 'PATCH', body: JSON.stringify(payload) });
        showToast('Web series updated!', 'success');
      } else {
        await apiFetch('/api/admin/series', { method: 'POST', body: JSON.stringify(payload) });
        showToast('Web series published!', 'success');
      }
      resetForm();
      loadTable();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('bulk-import-btn').addEventListener('click', async () => {
    try {
      const items = JSON.parse(document.getElementById('bulk-json-input').value.trim());
      const res = await apiFetch('/api/admin/series/bulk', { method: 'POST', body: JSON.stringify({ items }) });
      showToast(`Imported ${res.imported} web series!`, 'success');
      loadTable();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  async function loadTable(q = '') {
    const res = await apiFetch(`/api/admin/series?limit=40&q=${encodeURIComponent(q)}`);
    const tbody = document.getElementById('admin-series-tbody');
    const list = res.series || [];
    tbody.innerHTML = list.map((s) => `
      <tr>
        <td><a href="/watch?v=${encodeURIComponent(s.slug)}" target="_blank" style="color:var(--accent-bright);font-weight:600;">${escapeHtml(s.title)}</a></td>
        <td>${escapeHtml(s.ott_network || s.categories?.name || '-')}</td>
        <td>${Array.isArray(s.episodes) && s.episodes.length ? s.episodes.length : 1}</td>
        <td>${Number(s.views_count || 0)}</td>
        <td style="display:flex;gap:6px;">
          <button type="button" class="btn btn-secondary btn-sm edit-ser" data-id="${s.id}">Edit</button>
          <button type="button" class="btn btn-danger btn-sm del-ser" data-id="${s.id}">Del</button>
        </td>
      </tr>
    `).join('') || '<tr><td colspan="5">No web series yet.</td></tr>';

    tbody.querySelectorAll('.edit-ser').forEach((btn) => {
      btn.addEventListener('click', () => {
        const item = list.find((x) => x.id === btn.dataset.id);
        if (!item) return;
        editingId = item.id;
        document.getElementById('series-form-heading').textContent = `✏️ Editing: ${item.title}`;
        document.getElementById('sf-title').value = item.title || '';
        document.getElementById('sf-ott').value = item.ott_network || '';
        document.getElementById('sf-cat').value = item.category_id || '';
        document.getElementById('sf-thumb').value = item.thumbnail_url || '';
        document.getElementById('sf-lang').value = item.language || 'Hindi';
        document.getElementById('sf-cast').value = item.cast_names || '';
        document.getElementById('sf-desc').value = item.description || '';
        document.getElementById('sf-pub').checked = item.is_published !== false;
        document.getElementById('sf-feat').checked = item.is_featured === true;
        epBox.innerHTML = '';
        const eps = Array.isArray(item.episodes) && item.episodes.length ? item.episodes : [{ label: 'Full Episode', streaming_url: item.streaming_url, download_url: item.download_url }];
        eps.forEach(addEpisodeRow);
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
    });

    tbody.querySelectorAll('.del-ser').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (!confirm('Delete this web series?')) return;
        await apiFetch(`/api/admin/series/${btn.dataset.id}`, { method: 'DELETE' });
        showToast('Deleted!', 'success');
        loadTable(document.getElementById('admin-series-search').value);
      });
    });
  }

  document.getElementById('admin-series-search').addEventListener('input', (e) => loadTable(e.target.value));
  loadTable();
}

async function renderSitemapTab(panel) {
  const res = await apiFetch('/api/admin/settings');
  cachedSettings = res.settings || {};
  const sm = cachedSettings.sitemap_config || {};

  panel.innerHTML = `
    <div class="card">
      <h3 style="margin-bottom:10px;">🔄 External Sitemap Auto-Sync (Like DesiXplay)</h3>
      <p style="color:var(--text-secondary);font-size:0.86rem;margin-bottom:16px;">
        Automatically imports latest web series, detects multi-episode players, auto-assigns OTT/Categories, and places them at the top of Home.
      </p>
      <form id="sitemap-cfg-form">
        <div class="form-group">
          <label style="display:flex;align-items:center;gap:8px;cursor:pointer;">
            <input type="checkbox" id="sm-enabled" ${sm.enabled ? 'checked' : ''} />
            <strong>Enable Hourly Automatic Sitemap Sync</strong>
          </label>
        </div>
        <div class="form-group">
          <label class="form-label">Main Sitemap Index URL</label>
          <input id="sm-index" class="form-control" value="${escapeHtml(sm.sitemap_index_url || '')}" placeholder="https://example.com/sitemap_index.xml" />
        </div>
        <div class="form-group">
          <label class="form-label">Extra Post / Video Sitemap URLs (one per line)</label>
          <textarea id="sm-list" class="form-control" placeholder="https://site1.com/post-sitemap.xml">${escapeHtml((sm.video_sitemaps || []).join('\n'))}</textarea>
        </div>
        <div class="filter-bar">
          <div class="form-group">
            <label class="form-label">Max Series Per Sync (1-20)</label>
            <input id="sm-max" type="number" min="1" max="20" class="form-control" value="${sm.max_items_per_sync || 15}" />
          </div>
          <div class="form-group">
            <label class="form-label">Default OTT Label (Fallback)</label>
            <input id="sm-ott" class="form-control" value="${escapeHtml(sm.default_ott_network || '')}" placeholder="Hindi Web Series" />
          </div>
        </div>
        <div style="display:flex;gap:10px;flex-wrap:wrap;">
          <button type="submit" class="btn btn-primary">Save Sitemap Config</button>
          <button type="button" id="sm-sync-now" class="btn btn-secondary">🔄 Sync Now</button>
          <button type="button" id="sm-test-btn" class="btn btn-secondary">🧪 Test Main URL</button>
        </div>
      </form>
      <div id="sm-status-box" style="margin-top:16px;padding:12px;background:var(--bg-secondary);border:1px solid var(--border);border-radius:var(--radius-sm);font-size:0.86rem;">
        <strong>Last Result:</strong> ${escapeHtml(sm.last_result || 'Never synced')}
      </div>
    </div>
  `;

  document.getElementById('sitemap-cfg-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const value = {
      ...sm,
      enabled: document.getElementById('sm-enabled').checked,
      sitemap_index_url: document.getElementById('sm-index').value.trim(),
      video_sitemaps: document.getElementById('sm-list').value.split('\n').map((s) => s.trim()).filter(Boolean),
      max_items_per_sync: Number.parseInt(document.getElementById('sm-max').value || '15', 10) || 15,
      default_ott_network: document.getElementById('sm-ott').value.trim(),
    };
    await apiFetch('/api/admin/settings/sitemap_config', { method: 'PUT', body: JSON.stringify({ value }) });
    showToast('Sitemap settings saved!', 'success');
  });

  document.getElementById('sm-sync-now').addEventListener('click', async () => {
    const box = document.getElementById('sm-status-box');
    box.textContent = '⏳ Syncing sitemaps... please wait...';
    try {
      const r = await apiFetch('/api/admin/sitemap/sync', { method: 'POST' });
      box.innerHTML = `<strong>✅ Result:</strong> ${escapeHtml(r.summary || 'Done')}`;
      showToast('Sync complete!', 'success');
    } catch (err) {
      box.innerHTML = `<strong>❌ Error:</strong> ${escapeHtml(err.message)}`;
    }
  });

  document.getElementById('sm-test-btn').addEventListener('click', async () => {
    const url = document.getElementById('sm-index').value.trim() || document.getElementById('sm-list').value.split('\n')[0]?.trim();
    const box = document.getElementById('sm-status-box');
    try {
      const r = await apiFetch('/api/admin/sitemap/test', { method: 'POST', body: JSON.stringify({ url }) });
      box.innerHTML = `<strong>🧪 Test:</strong> Index=${r.isIndex}, Children=${r.childCount}, Items=${r.itemCount}`;
    } catch (err) {
      box.innerHTML = `<strong>❌ Test Failed:</strong> ${escapeHtml(err.message)}`;
    }
  });
}

async function renderAdsTab(panel) {
  const res = await apiFetch('/api/admin/settings');
  const ads = res.settings?.ads_config || {};
  panel.innerHTML = `
    <div class="card">
      <h3 style="margin-bottom:10px;">💰 Ads &amp; Monetization Slots</h3>
      <p style="color:var(--text-secondary);font-size:0.86rem;margin-bottom:16px;">Paste ExoClick, TrafficJunky, JuicyAds, Adsterra, or PopAds HTML/JS snippets below.</p>
      <form id="ads-form">
        <div class="form-group">
          <label style="display:flex;align-items:center;gap:8px;cursor:pointer;">
            <input type="checkbox" id="ads-enabled" ${ads.enabled !== false ? 'checked' : ''} />
            <strong>Enable All Ads Globally</strong>
          </label>
        </div>
        <div class="form-group"><label class="form-label">Header Banner (728x90 / 320x50)</label><textarea id="ad-header" class="form-control">${escapeHtml(ads.header_banner || '')}</textarea></div>
        <div class="form-group"><label class="form-label">Home / Browse In-Feed Banner</label><textarea id="ad-infeed" class="form-control">${escapeHtml(ads.infeed_banner || '')}</textarea></div>
        <div class="form-group"><label class="form-label">Above Player Banner</label><textarea id="ad-ptop" class="form-control">${escapeHtml(ads.player_top_ad || '')}</textarea></div>
        <div class="form-group"><label class="form-label">Below Player Banner</label><textarea id="ad-pbot" class="form-control">${escapeHtml(ads.player_bottom_ad || '')}</textarea></div>
        <div class="form-group"><label class="form-label">Episodes / Download Slot Banner</label><textarea id="ad-dl" class="form-control">${escapeHtml(ads.download_ad || '')}</textarea></div>
        <div class="form-group"><label class="form-label">Global Script (Popunder / Social Bar / Interstitial)</label><textarea id="ad-global" class="form-control">${escapeHtml(ads.global_script || '')}</textarea></div>
        <button type="submit" class="btn btn-primary">Save Ad Codes</button>
      </form>
    </div>
  `;

  document.getElementById('ads-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const value = {
      enabled: document.getElementById('ads-enabled').checked,
      header_banner: document.getElementById('ad-header').value,
      infeed_banner: document.getElementById('ad-infeed').value,
      player_top_ad: document.getElementById('ad-ptop').value,
      player_bottom_ad: document.getElementById('ad-pbot').value,
      download_ad: document.getElementById('ad-dl').value,
      global_script: document.getElementById('ad-global').value,
    };
    await apiFetch('/api/admin/settings/ads_config', { method: 'PUT', body: JSON.stringify({ value }) });
    showToast('Ad slots saved!', 'success');
  });
}

async function renderCategoriesTab(panel) {
  const res = await apiFetch('/api/admin/categories');
  const cats = res.categories || [];
  panel.innerHTML = `
    <div class="card" style="margin-bottom:18px;">
      <h3 style="margin-bottom:12px;">➕ Add / Update Category or OTT Network</h3>
      <form id="cat-form" class="filter-bar">
        <input id="cat-name" class="form-control" required placeholder="Name (e.g. Ullu Web Series)" />
        <input id="cat-desc" class="form-control" placeholder="SEO Description..." />
        <input id="cat-order" type="number" class="form-control" style="max-width:100px;" value="0" />
        <label style="display:flex;align-items:center;gap:6px;"><input type="checkbox" id="cat-ott" /> OTT Network</label>
        <button type="submit" class="btn btn-primary">Save</button>
      </form>
    </div>
    <div class="card">
      <div class="table-wrap">
        <table>
          <thead><tr><th>Name</th><th>Slug</th><th>Type</th><th>Action</th></tr></thead>
          <tbody>
            ${cats.map((c) => `
              <tr>
                <td>${escapeHtml(c.name)}</td>
                <td>${escapeHtml(c.slug)}</td>
                <td>${c.is_ott_network ? 'OTT Network' : 'Genre'}</td>
                <td><button class="btn btn-danger btn-sm del-cat" data-id="${c.id}">Delete</button></td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;

  document.getElementById('cat-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    await apiFetch('/api/admin/categories', {
      method: 'POST',
      body: JSON.stringify({
        name: document.getElementById('cat-name').value.trim(),
        description: document.getElementById('cat-desc').value.trim(),
        sort_order: Number.parseInt(document.getElementById('cat-order').value || '0', 10) || 0,
        is_ott_network: document.getElementById('cat-ott').checked,
      }),
    });
    showToast('Category saved!', 'success');
    renderCategoriesTab(panel);
  });

  panel.querySelectorAll('.del-cat').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!confirm('Delete category?')) return;
      await apiFetch(`/api/admin/categories/${btn.dataset.id}`, { method: 'DELETE' });
      renderCategoriesTab(panel);
    });
  });
}

async function renderAnnouncementsTab(panel) {
  const res = await apiFetch('/api/admin/announcements');
  const list = res.announcements || [];
  panel.innerHTML = `
    <div class="card" style="margin-bottom:18px;">
      <h3 style="margin-bottom:12px;">📢 Top Announcement Bar</h3>
      <form id="ann-form" class="filter-bar">
        <input id="ann-title" class="form-control" required placeholder="Title (e.g. New Domain / Update)" />
        <input id="ann-msg" class="form-control" required placeholder="Message..." style="flex:2;" />
        <button type="submit" class="btn btn-primary">Publish</button>
      </form>
    </div>
    <div class="card">
      <div class="table-wrap">
        <table>
          <thead><tr><th>Title</th><th>Message</th><th>Action</th></tr></thead>
          <tbody>
            ${list.map((a) => `
              <tr>
                <td>${escapeHtml(a.title)}</td>
                <td>${escapeHtml(a.message)}</td>
                <td><button class="btn btn-danger btn-sm del-ann" data-id="${a.id}">Delete</button></td>
              </tr>
            `).join('') || '<tr><td colspan="3">No announcements.</td></tr>'}
          </tbody>
        </table>
      </div>
    </div>
  `;

  document.getElementById('ann-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    await apiFetch('/api/admin/announcements', {
      method: 'POST',
      body: JSON.stringify({
        title: document.getElementById('ann-title').value.trim(),
        message: document.getElementById('ann-msg').value.trim(),
      }),
    });
    showToast('Announcement added!', 'success');
    renderAnnouncementsTab(panel);
  });

  panel.querySelectorAll('.del-ann').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await apiFetch(`/api/admin/announcements/${btn.dataset.id}`, { method: 'DELETE' });
      renderAnnouncementsTab(panel);
    });
  });
}

async function renderReportsTab(panel) {
  const res = await apiFetch('/api/admin/reports');
  const list = res.reports || [];
  panel.innerHTML = `
    <div class="card">
      <h3 style="margin-bottom:12px;">🚩 DMCA, Takedowns &amp; Broken Link Reports</h3>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Type</th><th>Subject</th><th>Email</th><th>Status</th><th>Actions</th></tr></thead>
          <tbody>
            ${list.map((r) => `
              <tr>
                <td>${escapeHtml(r.report_type)}</td>
                <td><strong>${escapeHtml(r.subject)}</strong><br><small style="color:var(--text-secondary);">${escapeHtml(r.details)}</small></td>
                <td>${escapeHtml(r.reporter_email || '-')}</td>
                <td><span class="badge ${r.status === 'open' ? 'badge-danger' : 'badge-free'}">${escapeHtml(r.status)}</span></td>
                <td style="display:flex;gap:6px;flex-wrap:wrap;">
                  <button class="btn btn-secondary btn-sm res-rep" data-id="${r.id}">Resolve</button>
                  ${r.series_id ? `<button class="btn btn-danger btn-sm del-rep-ser" data-id="${r.id}" data-sid="${r.series_id}">Delete Series</button>` : ''}
                </td>
              </tr>
            `).join('') || '<tr><td colspan="5">No reports yet.</td></tr>'}
          </tbody>
        </table>
      </div>
    </div>
  `;

  panel.querySelectorAll('.res-rep').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await apiFetch(`/api/admin/reports/${btn.dataset.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'resolved' }) });
      showToast('Resolved!', 'success');
      renderReportsTab(panel);
    });
  });

  panel.querySelectorAll('.del-rep-ser').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!confirm('Delete reported series and resolve ticket?')) return;
      await apiFetch(`/api/admin/reports/${btn.dataset.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'resolved', delete_series: true, series_id: btn.dataset.sid }),
      });
      showToast('Series removed & ticket resolved!', 'success');
      renderReportsTab(panel);
    });
  });
}

async function renderSeoTab(panel) {
  const res = await apiFetch('/api/admin/settings');
  const site = res.settings?.site_config || {};
  const seo = res.settings?.seo_config || {};
  const home = seo.pages?.home || {};
  const vids = seo.pages?.videos || {};

  panel.innerHTML = `
    <div class="card" style="margin-bottom:18px;">
      <h3 style="margin-bottom:12px;">🔍 Google Search Console &amp; Meta SEO</h3>
      <form id="seo-form">
        <div class="form-group">
          <label class="form-label">Google Site Verification Code (content="...")</label>
          <input id="seo-gverify" class="form-control" value="${escapeHtml(seo.google_verification || '')}" placeholder="Paste verification token only" />
        </div>
        <div class="form-group"><label class="form-label">Home Page SEO Title</label><input id="seo-ht" class="form-control" value="${escapeHtml(home.title || '')}" /></div>
        <div class="form-group"><label class="form-label">Home Page Meta Description</label><textarea id="seo-hd" class="form-control">${escapeHtml(home.description || '')}</textarea></div>
        <div class="form-group"><label class="form-label">Home Page Keywords</label><input id="seo-hk" class="form-control" value="${escapeHtml(home.keywords || '')}" /></div>
        <div class="form-group"><label class="form-label">All Web Series Page SEO Title</label><input id="seo-vt" class="form-control" value="${escapeHtml(vids.title || '')}" /></div>
        <button type="submit" class="btn btn-primary">Save SEO Config</button>
      </form>
    </div>

    <div class="card">
      <h3 style="margin-bottom:12px;">⚙️ Site Controls</h3>
      <form id="site-cfg-form">
        <div class="form-group"><label style="display:flex;gap:8px;align-items:center;"><input type="checkbox" id="sc-age" ${site.age_gate_enabled !== false ? 'checked' : ''} /> 18+ Age Gate Modal Enabled</label></div>
        <div class="form-group"><label style="display:flex;gap:8px;align-items:center;"><input type="checkbox" id="sc-maint" ${site.maintenance_mode ? 'checked' : ''} /> Maintenance Mode Banner</label></div>
        <button type="submit" class="btn btn-secondary">Save Site Controls</button>
      </form>
    </div>
  `;

  document.getElementById('seo-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const value = {
      ...seo,
      google_verification: document.getElementById('seo-gverify').value.trim(),
      pages: {
        ...(seo.pages || {}),
        home: {
          title: document.getElementById('seo-ht').value.trim(),
          description: document.getElementById('seo-hd').value.trim(),
          keywords: document.getElementById('seo-hk').value.trim(),
        },
        videos: {
          ...(seo.pages?.videos || {}),
          title: document.getElementById('seo-vt').value.trim(),
        },
      },
    };
    await apiFetch('/api/admin/settings/seo_config', { method: 'PUT', body: JSON.stringify({ value }) });
    showToast('SEO settings updated!', 'success');
  });

  document.getElementById('site-cfg-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const value = {
      ...site,
      age_gate_enabled: document.getElementById('sc-age').checked,
      maintenance_mode: document.getElementById('sc-maint').checked,
    };
    await apiFetch('/api/admin/settings/site_config', { method: 'PUT', body: JSON.stringify({ value }) });
    showToast('Site controls updated!', 'success');
  });
}

async function renderLogsTab(panel) {
  const res = await apiFetch('/api/admin/logs');
  panel.innerHTML = `
    <div class="card">
      <h3 style="margin-bottom:12px;">📜 Admin &amp; Sync Logs</h3>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Actor</th><th>Action</th><th>Target</th><th>Details</th><th>Date</th></tr></thead>
          <tbody>
            ${(res.logs || []).map((l) => `
              <tr>
                <td>${escapeHtml(l.actor)}</td>
                <td>${escapeHtml(l.action)}</td>
                <td>${escapeHtml(l.target_type)}</td>
                <td><small>${escapeHtml(JSON.stringify(l.meta || {}))}</small></td>
                <td>${formatDate(l.created_at)}</td>
              </tr>
            `).join('') || '<tr><td colspan="5">No logs yet.</td></tr>'}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

async function switchTab(tab) {
  currentTab = tab;
  document.querySelectorAll('#admin-tabs .tab-btn').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  const panel = document.getElementById('admin-panel-content');
  panel.innerHTML = '<div class="card">Loading...</div>';

  try {
    if (tab === 'overview') await renderOverview(panel);
    else if (tab === 'series') await renderSeriesTab(panel);
    else if (tab === 'sitemap') await renderSitemapTab(panel);
    else if (tab === 'ads') await renderAdsTab(panel);
    else if (tab === 'categories') await renderCategoriesTab(panel);
    else if (tab === 'announcements') await renderAnnouncementsTab(panel);
    else if (tab === 'reports') await renderReportsTab(panel);
    else if (tab === 'seo') await renderSeoTab(panel);
    else if (tab === 'logs') await renderLogsTab(panel);
  } catch (err) {
    panel.innerHTML = `<div class="empty-state">${escapeHtml(err.message)}</div>`;
  }
}

export async function initAdminPage() {
  const auth = await initApp({ checkAdminAuth: true });
  if (!auth?.permissions?.is_staff) {
    renderAdminLoginGate();
    return;
  }

  document.getElementById('admin-logout-btn')?.addEventListener('click', () => {
    clearSession();
    window.location.reload();
  });

  document.getElementById('admin-tabs')?.addEventListener('click', (e) => {
    const btn = e.target.closest('.tab-btn');
    if (btn) switchTab(btn.dataset.tab);
  });

  switchTab('overview');
}
