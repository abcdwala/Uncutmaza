import {
  errorResponse,
  isValidHttpUrl,
  isValidUuid,
  jsonResponse,
  parsePagination,
  readJson,
  sanitizeText,
  slugify,
} from './utils.js';
import { requireStaff } from './security.js';
import { debugTestSitemap, purgePublicFeedCache, runSitemapSync } from './sitemap.js';

const ALLOWED_SETTINGS_KEYS = new Set(['site_config', 'ads_config', 'seo_config', 'sitemap_config']);

async function logAdminAction(db, actor, action, targetType = '', targetId = '', meta = {}) {
  try {
    await db.insert('admin_logs', {
      actor: actor || 'admin',
      action,
      target_type: targetType,
      target_id: String(targetId || ''),
      meta,
    });
  } catch {}
}

function getActorLabel(ctx) {
  return ctx.auth?.profile?.username || ctx.auth?.user?.email || 'admin';
}

function normalizeEpisodesInput(episodesRaw, fallbackStream = '', fallbackDownload = '') {
  if (Array.isArray(episodesRaw) && episodesRaw.length > 0) {
    const clean = episodesRaw
      .map((ep, idx) => ({
        label: sanitizeText(ep?.label || `Episode ${idx + 1}`, 60),
        streaming_url: String(ep?.streaming_url || '').trim(),
        download_url: String(ep?.download_url || '').trim(),
      }))
      .filter((ep) => ep.streaming_url);
    if (clean.length > 0) return clean;
  }
  if (fallbackStream) {
    return [{ label: 'Full Episode', streaming_url: fallbackStream, download_url: fallbackDownload || '' }];
  }
  return [];
}

async function attachSeriesTags(db, seriesId, rawTags) {
  if (!seriesId) return;
  const tagNames = Array.isArray(rawTags)
    ? rawTags
    : String(rawTags || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

  await db.remove('series_tags', { series_id: `eq.${seriesId}` }).catch(() => {});
  if (!tagNames.length) return;

  const payloads = [];
  const seen = new Set();
  for (const raw of tagNames.slice(0, 12)) {
    const name = sanitizeText(raw, 40);
    const sl = slugify(name, false);
    if (name && sl && !seen.has(sl)) {
      seen.add(sl);
      payloads.push({ name, slug: sl });
    }
  }
  if (!payloads.length) return;

  await db.upsert('tags', payloads, 'slug');
  const slugs = payloads.map((t) => t.slug);
  const { data: tagRows } = await db.select('tags', { filters: { slug: `in.(${slugs.join(',')})` } });
  const joinRows = (tagRows || []).map((t) => ({ series_id: seriesId, tag_id: t.id }));
  if (joinRows.length) await db.upsert('series_tags', joinRows, 'series_id,tag_id');
}

export function registerAdminRoutes(router) {
  // GET /api/admin/overview
  router.get('/api/admin/overview', async (_request, ctx) => {
    const err = requireStaff(ctx);
    if (err) return err;

    const [
      { count: totalSeries },
      { count: publishedSeries },
      { count: openReports },
      { count: totalCategories },
      { data: seriesViews },
      { data: settingsRows },
      { data: recentLogs },
    ] = await Promise.all([
      ctx.db.select('series', { select: 'id', limit: 1, countExact: true }),
      ctx.db.select('series', { select: 'id', filters: { is_published: 'eq.true' }, limit: 1, countExact: true }),
      ctx.db.select('reports', { select: 'id', filters: { status: 'eq.open' }, limit: 1, countExact: true }),
      ctx.db.select('categories', { select: 'id', filters: { is_active: 'eq.true' }, limit: 1, countExact: true }),
      ctx.db.select('series', { select: 'views_count', limit: 1000 }),
      ctx.db.select('site_settings', { select: 'key,value' }),
      ctx.db.select('admin_logs', { order: 'created_at.desc', limit: 15 }),
    ]);

    const totalViews = (seriesViews || []).reduce((sum, r) => sum + Number(r.views_count || 0), 0);
    const settings = {};
    for (const r of settingsRows || []) settings[r.key] = r.value;

    return jsonResponse({
      ok: true,
      stats: {
        total_series: totalSeries || 0,
        published_series: publishedSeries || 0,
        total_views: totalViews,
        open_reports: openReports || 0,
        total_categories: totalCategories || 0,
        ads_enabled: settings.ads_config?.enabled === true,
        sitemap_enabled: settings.sitemap_config?.enabled === true,
        last_sitemap_result: settings.sitemap_config?.last_result || 'Never synced',
      },
      recent_logs: recentLogs || [],
    });
  });

  // GET /api/admin/series
  router.get('/api/admin/series', async (request, ctx) => {
    const err = requireStaff(ctx);
    if (err) return err;

    const url = new URL(request.url);
    const { page, limit, offset } = parsePagination(url, 25, 100);
    const q = sanitizeText(url.searchParams.get('q') || '', 100);
    let orExpr = '';
    if (q) {
      const safeQ = q.replace(/[,()]/g, ' ');
      orExpr = `(title.ilike.*${safeQ}*,ott_network.ilike.*${safeQ}*)`;
    }

    const { data, count, error } = await ctx.db.select('series', {
      select: '*,categories(id,name,slug)',
      or: orExpr,
      order: 'created_at.desc,id.desc',
      limit,
      offset,
      countExact: true,
    });
    if (error) return errorResponse(error.message, 500);

    return jsonResponse({
      ok: true,
      series: data || [],
      pagination: { page, limit, total: count || 0, total_pages: Math.ceil((count || 0) / limit) },
    });
  });

  // POST /api/admin/series
  router.post('/api/admin/series', async (request, ctx) => {
    const err = requireStaff(ctx);
    if (err) return err;

    const body = await readJson(request);
    if (!body) return errorResponse('Invalid JSON payload.');

    const title = sanitizeText(body.title, 180);
    if (!title) return errorResponse('Series title is required.');

    const streamingUrl = String(body.streaming_url || '').trim();
    const downloadUrl = String(body.download_url || '').trim();
    const episodes = normalizeEpisodesInput(body.episodes, streamingUrl, downloadUrl);
    if (!streamingUrl && episodes.length === 0) {
      return errorResponse('At least one streaming URL or episode is required.');
    }

    const slugVal = body.slug ? slugify(body.slug, false) : slugify(title, true);
    const payload = {
      title,
      slug: slugVal,
      description: sanitizeText(body.description || `Watch and download ${title} all episodes free in HD on UncutMoza.`, 3000),
      category_id: isValidUuid(body.category_id) ? body.category_id : null,
      ott_network: sanitizeText(body.ott_network || '', 60),
      cast_names: sanitizeText(body.cast_names || '', 250),
      release_year: Number.parseInt(body.release_year || '2026', 10) || 2026,
      language: sanitizeText(body.language || 'Hindi', 40),
      quality: sanitizeText(body.quality || 'HD', 20),
      thumbnail_url: String(body.thumbnail_url || '/assets/images/og-cover.svg').trim(),
      streaming_url: streamingUrl || episodes[0]?.streaming_url || '',
      download_url: downloadUrl || episodes[0]?.download_url || '',
      duration_seconds: Number.parseInt(body.duration_seconds || '0', 10) || 0,
      episodes,
      is_featured: body.is_featured === true,
      is_published: body.is_published !== false,
    };

    const { data, error } = await ctx.db.insert('series', payload);
    if (error) return errorResponse(error.message, 400);

    const created = data?.[0];
    if (created?.id && body.tags) {
      await attachSeriesTags(ctx.db, created.id, body.tags);
    }

    ctx.waitUntil(purgePublicFeedCache(ctx.env.SITE_URL || new URL(request.url).origin));
    ctx.waitUntil(logAdminAction(ctx.db, getActorLabel(ctx), 'create_series', 'series', created?.id, { title }));

    return jsonResponse({ ok: true, series: created }, 201);
  });

  // PATCH /api/admin/series/:id
  router.patch('/api/admin/series/:id', async (request, ctx) => {
    const err = requireStaff(ctx);
    if (err) return err;

    const id = ctx.params.id;
    if (!isValidUuid(id)) return errorResponse('Invalid series ID.');

    const body = await readJson(request);
    if (!body) return errorResponse('Invalid JSON payload.');

    const updates = {};
    if (body.title !== undefined) updates.title = sanitizeText(body.title, 180);
    if (body.description !== undefined) updates.description = sanitizeText(body.description, 3000);
    if (body.category_id !== undefined) updates.category_id = isValidUuid(body.category_id) ? body.category_id : null;
    if (body.ott_network !== undefined) updates.ott_network = sanitizeText(body.ott_network, 60);
    if (body.cast_names !== undefined) updates.cast_names = sanitizeText(body.cast_names, 250);
    if (body.release_year !== undefined) updates.release_year = Number.parseInt(body.release_year, 10) || 2026;
    if (body.language !== undefined) updates.language = sanitizeText(body.language, 40);
    if (body.quality !== undefined) updates.quality = sanitizeText(body.quality, 20);
    if (body.thumbnail_url !== undefined) updates.thumbnail_url = String(body.thumbnail_url || '').trim();
    if (body.streaming_url !== undefined) updates.streaming_url = String(body.streaming_url || '').trim();
    if (body.download_url !== undefined) updates.download_url = String(body.download_url || '').trim();
    if (body.duration_seconds !== undefined) updates.duration_seconds = Number.parseInt(body.duration_seconds, 10) || 0;
    if (body.is_featured !== undefined) updates.is_featured = body.is_featured === true;
    if (body.is_published !== undefined) updates.is_published = body.is_published === true;
    if (Array.isArray(body.episodes)) {
      updates.episodes = normalizeEpisodesInput(body.episodes, updates.streaming_url, updates.download_url);
      if (!updates.streaming_url && updates.episodes[0]?.streaming_url) {
        updates.streaming_url = updates.episodes[0].streaming_url;
      }
    }

    const { data, error } = await ctx.db.update('series', { id: `eq.${id}` }, updates);
    if (error) return errorResponse(error.message, 400);

    if (body.tags !== undefined) {
      await attachSeriesTags(ctx.db, id, body.tags);
    }

    ctx.waitUntil(purgePublicFeedCache(ctx.env.SITE_URL || new URL(request.url).origin));
    ctx.waitUntil(logAdminAction(ctx.db, getActorLabel(ctx), 'update_series', 'series', id));

    return jsonResponse({ ok: true, series: data?.[0] || null });
  });

  // DELETE /api/admin/series/:id
  router.delete('/api/admin/series/:id', async (request, ctx) => {
    const err = requireStaff(ctx);
    if (err) return err;

    const id = ctx.params.id;
    if (!isValidUuid(id)) return errorResponse('Invalid series ID.');

    const { error } = await ctx.db.remove('series', { id: `eq.${id}` });
    if (error) return errorResponse(error.message, 400);

    ctx.waitUntil(purgePublicFeedCache(ctx.env.SITE_URL || new URL(request.url).origin));
    ctx.waitUntil(logAdminAction(ctx.db, getActorLabel(ctx), 'delete_series', 'series', id));

    return jsonResponse({ ok: true });
  });

  // POST /api/admin/series/bulk
  router.post('/api/admin/series/bulk', async (request, ctx) => {
    const err = requireStaff(ctx);
    if (err) return err;

    const body = await readJson(request);
    const items = Array.isArray(body?.items) ? body.items : [];
    if (!items.length) return errorResponse('Provide an items array for bulk import.');

    let imported = 0;
    const errors = [];
    for (const row of items.slice(0, 50)) {
      const title = sanitizeText(row.title, 180);
      const stream = String(row.streaming_url || '').trim();
      const episodes = normalizeEpisodesInput(row.episodes, stream, row.download_url || '');
      if (!title || (!stream && episodes.length === 0)) {
        errors.push(`Skipped invalid row: ${title || 'no title'}`);
        continue;
      }
      const { error } = await ctx.db.insert('series', {
        title,
        slug: slugify(title, true),
        description: sanitizeText(row.description || `Watch ${title} all episodes free on UncutMoza.`, 2500),
        category_id: isValidUuid(row.category_id) ? row.category_id : null,
        ott_network: sanitizeText(row.ott_network || 'Hindi Web Series', 60),
        language: sanitizeText(row.language || 'Hindi', 40),
        quality: sanitizeText(row.quality || 'HD', 20),
        thumbnail_url: String(row.thumbnail_url || '/assets/images/og-cover.svg').trim(),
        streaming_url: stream || episodes[0].streaming_url,
        download_url: String(row.download_url || '').trim(),
        episodes,
        is_published: true,
      });
      if (error) errors.push(`${title}: ${error.message}`);
      else imported += 1;
    }

    ctx.waitUntil(purgePublicFeedCache(ctx.env.SITE_URL || new URL(request.url).origin));
    ctx.waitUntil(logAdminAction(ctx.db, getActorLabel(ctx), 'bulk_import', 'series', '', { imported }));

    return jsonResponse({ ok: true, imported, errors });
  });

  // Categories CRUD
  router.get('/api/admin/categories', async (_request, ctx) => {
    const err = requireStaff(ctx);
    if (err) return err;
    const { data, error } = await ctx.db.select('categories', { order: 'sort_order.asc,name.asc' });
    if (error) return errorResponse(error.message, 500);
    return jsonResponse({ ok: true, categories: data || [] });
  });

  router.post('/api/admin/categories', async (request, ctx) => {
    const err = requireStaff(ctx);
    if (err) return err;
    const body = await readJson(request);
    const name = sanitizeText(body?.name, 60);
    if (!name) return errorResponse('Category name required.');

    const slug = slugify(body?.slug || name, false);
    const { data, error } = await ctx.db.upsert(
      'categories',
      {
        name,
        slug,
        description: sanitizeText(body?.description || '', 300),
        is_ott_network: body?.is_ott_network === true,
        sort_order: Number.parseInt(body?.sort_order || '0', 10) || 0,
        is_active: body?.is_active !== false,
      },
      'slug'
    );
    if (error) return errorResponse(error.message, 400);

    ctx.waitUntil(purgePublicFeedCache(ctx.env.SITE_URL || new URL(request.url).origin));
    return jsonResponse({ ok: true, category: data?.[0] || null });
  });

  router.delete('/api/admin/categories/:id', async (request, ctx) => {
    const err = requireStaff(ctx);
    if (err) return err;
    if (!isValidUuid(ctx.params.id)) return errorResponse('Invalid category ID.');

    const { error } = await ctx.db.remove('categories', { id: `eq.${ctx.params.id}` });
    if (error) return errorResponse(error.message, 400);

    ctx.waitUntil(purgePublicFeedCache(ctx.env.SITE_URL || new URL(request.url).origin));
    return jsonResponse({ ok: true });
  });

  // Announcements CRUD
  router.get('/api/admin/announcements', async (_request, ctx) => {
    const err = requireStaff(ctx);
    if (err) return err;
    const { data, error } = await ctx.db.select('announcements', { order: 'created_at.desc', limit: 30 });
    if (error) return errorResponse(error.message, 500);
    return jsonResponse({ ok: true, announcements: data || [] });
  });

  router.post('/api/admin/announcements', async (request, ctx) => {
    const err = requireStaff(ctx);
    if (err) return err;
    const body = await readJson(request);
    const title = sanitizeText(body?.title, 80);
    const message = sanitizeText(body?.message, 300);
    if (!title || !message) return errorResponse('Title and message required.');

    const { data, error } = await ctx.db.insert('announcements', {
      title,
      message,
      is_active: body?.is_active !== false,
    });
    if (error) return errorResponse(error.message, 400);

    return jsonResponse({ ok: true, announcement: data?.[0] || null });
  });

  router.delete('/api/admin/announcements/:id', async (_request, ctx) => {
    const err = requireStaff(ctx);
    if (err) return err;
    if (!isValidUuid(ctx.params.id)) return errorResponse('Invalid ID.');
    const { error } = await ctx.db.remove('announcements', { id: `eq.${ctx.params.id}` });
    if (error) return errorResponse(error.message, 400);
    return jsonResponse({ ok: true });
  });

  // DMCA / Reports Management
  router.get('/api/admin/reports', async (_request, ctx) => {
    const err = requireStaff(ctx);
    if (err) return err;
    const { data, error } = await ctx.db.select('reports', {
      select: '*,series(id,title,slug)',
      order: 'created_at.desc',
      limit: 100,
    });
    if (error) return errorResponse(error.message, 500);
    return jsonResponse({ ok: true, reports: data || [] });
  });

  router.patch('/api/admin/reports/:id', async (request, ctx) => {
    const err = requireStaff(ctx);
    if (err) return err;
    if (!isValidUuid(ctx.params.id)) return errorResponse('Invalid report ID.');

    const body = await readJson(request);
    const status = ['open', 'in_review', 'resolved', 'dismissed'].includes(body?.status) ? body.status : 'resolved';
    const adminNote = sanitizeText(body?.admin_note || '', 400);

    if (body?.delete_series === true && isValidUuid(body?.series_id)) {
      await ctx.db.remove('series', { id: `eq.${body.series_id}` });
      ctx.waitUntil(purgePublicFeedCache(ctx.env.SITE_URL || new URL(request.url).origin));
    }

    const { data, error } = await ctx.db.update('reports', { id: `eq.${ctx.params.id}` }, { status, admin_note: adminNote });
    if (error) return errorResponse(error.message, 400);

    ctx.waitUntil(logAdminAction(ctx.db, getActorLabel(ctx), 'update_report', 'reports', ctx.params.id, { status }));
    return jsonResponse({ ok: true, report: data?.[0] || null });
  });

  // Settings (site_config, ads_config, seo_config, sitemap_config)
  router.get('/api/admin/settings', async (_request, ctx) => {
    const err = requireStaff(ctx);
    if (err) return err;
    const { data, error } = await ctx.db.select('site_settings');
    if (error) return errorResponse(error.message, 500);
    const settings = {};
    for (const r of data || []) settings[r.key] = r.value;
    return jsonResponse({ ok: true, settings });
  });

  router.put('/api/admin/settings/:key', async (request, ctx) => {
    const err = requireStaff(ctx);
    if (err) return err;
    const key = ctx.params.key;
    if (!ALLOWED_SETTINGS_KEYS.has(key)) return errorResponse('Invalid settings key.');

    const body = await readJson(request);
    if (!body || typeof body.value !== 'object') return errorResponse('Settings value object required.');

    const isPublic = key !== 'sitemap_config';
    const { data, error } = await ctx.db.upsert('site_settings', { key, value: body.value, is_public: isPublic }, 'key');
    if (error) return errorResponse(error.message, 400);

    ctx.waitUntil(purgePublicFeedCache(ctx.env.SITE_URL || new URL(request.url).origin));
    ctx.waitUntil(logAdminAction(ctx.db, getActorLabel(ctx), 'update_settings', 'site_settings', key));
    return jsonResponse({ ok: true, setting: data?.[0] || null });
  });

  // Sitemap Sync & Debug
  router.post('/api/admin/sitemap/sync', async (request, ctx) => {
    const err = requireStaff(ctx);
    if (err) return err;
    const origin = ctx.env.SITE_URL || new URL(request.url).origin;
    const res = await runSitemapSync(ctx.db, { force: true, origin });
    ctx.waitUntil(logAdminAction(ctx.db, getActorLabel(ctx), 'sitemap_sync', 'sitemap', '', { imported: res.imported || 0 }));
    return jsonResponse(res, res.ok ? 200 : 400);
  });

  router.post('/api/admin/sitemap/test', async (request, ctx) => {
    const err = requireStaff(ctx);
    if (err) return err;
    const body = await readJson(request);
    if (!isValidHttpUrl(body?.url)) return errorResponse('Valid HTTP/HTTPS sitemap URL required.');
    const res = await debugTestSitemap(body.url);
    return jsonResponse(res, res.ok ? 200 : 400);
  });

  // Logs
  router.get('/api/admin/logs', async (_request, ctx) => {
    const err = requireStaff(ctx);
    if (err) return err;
    const { data, error } = await ctx.db.select('admin_logs', { order: 'created_at.desc', limit: 60 });
    if (error) return errorResponse(error.message, 500);
    return jsonResponse({ ok: true, logs: data || [] });
  });
}
