import { errorResponse, jsonResponse, parsePagination, isValidUuid, readJson, sanitizeText } from './utils.js';
import { handleSignedStreamProxy, handleThumbProxy, resolveFreshSeriesFromLoc, signStreamToken } from './sitemap.js';
import { notifyTelegramAdmins } from './telegram.js';

const FAST_PUBLIC_CACHE = {
  'Cache-Control': 'public, max-age=10, s-maxage=20, stale-while-revalidate=30',
};

function sanitizeSeriesForList(item) {
  const episodes = Array.isArray(item.episodes) ? item.episodes : [];
  let sourceOrigin = '';
  if (item.source_url) {
    try {
      sourceOrigin = new URL(item.source_url).origin;
    } catch {}
  }
  return {
    id: item.id,
    title: item.title,
    slug: item.slug,
    description: item.description,
    category_id: item.category_id,
    category: item.categories || null,
    ott_network: item.ott_network || '',
    cast_names: item.cast_names || '',
    release_year: item.release_year || 2026,
    language: item.language || 'Hindi',
    quality: item.quality || 'HD',
    thumbnail_url: item.thumbnail_url,
    source_origin: sourceOrigin,
    duration_seconds: item.duration_seconds || 0,
    episodes_count: episodes.length > 0 ? episodes.length : 1,
    is_featured: item.is_featured === true,
    views_count: Number(item.views_count || 0),
    likes_count: Number(item.likes_count || 0),
    created_at: item.created_at,
  };
}

function isThirdPartyEmbedHost(url) {
  const lower = String(url || '').toLowerCase();
  return [
    'streamta.', 'streamtape.', 'strtape.', 'strtpe.', 'stape.',
    'dood.', 'd000d.', 'do0od.', 'ds2play.', 'myvidplay.',
    'filemoon.', 'vidhide.', 'streamwish.', 'mixdrop.', 'voe.sx',
    'upstream.', 'lulustream.', 'mediadelivery.net', 'youtube.com',
    'youtu.be', 'vimeo.com', 'dailymotion.com', 'ok.ru', 'abyss.to',
  ].some((h) => lower.includes(h));
}

async function withEdgeCache(request, ctx, computeFn) {
  const cacheKey = new Request(request.url, { method: 'GET' });
  try {
    const hit = await caches.default.match(cacheKey);
    if (hit) return hit;
  } catch {}

  const freshRes = await computeFn();
  if (freshRes.status === 200) {
    ctx.waitUntil(caches.default.put(cacheKey, freshRes.clone()).catch(() => {}));
  }
  return freshRes;
}

export function registerSeriesRoutes(router) {
  router.get('/api/media/thumb', async (request, ctx) => handleThumbProxy(request, ctx));
  router.get('/api/media/stream', async (request, ctx) => handleSignedStreamProxy(request, ctx));

  // GET /api/public/config
  router.get('/api/public/config', async (request, ctx) => {
    return withEdgeCache(request, ctx, async () => {
      const [{ data: settingsRows }, { data: announcements }] = await Promise.all([
        ctx.db.select('site_settings', {
          select: 'key,value',
          filters: { is_public: 'eq.true' },
        }),
        ctx.db.select('announcements', {
          select: 'id,title,message,created_at',
          filters: { is_active: 'eq.true' },
          order: 'created_at.desc',
          limit: 3,
        }),
      ]);

      const settings = {};
      for (const row of settingsRows || []) {
        settings[row.key] = row.value;
      }

      return jsonResponse({ ok: true, settings, announcements: announcements || [] }, 200, FAST_PUBLIC_CACHE);
    });
  });

  // GET /api/series
  router.get('/api/series', async (request, ctx) => {
    return withEdgeCache(request, ctx, async () => {
      const url = new URL(request.url);
      const { page, limit, offset } = parsePagination(url, 24, 48);
      const q = sanitizeText(url.searchParams.get('q') || '', 100);
      const category = sanitizeText(url.searchParams.get('category') || '', 80);
      const tag = sanitizeText(url.searchParams.get('tag') || '', 80);
      const ott = sanitizeText(url.searchParams.get('ott') || '', 50);
      const featured = url.searchParams.get('featured');
      const sort = url.searchParams.get('sort') || 'newest';

      const filters = { is_published: 'eq.true' };
      if (featured === 'true') filters.is_featured = 'eq.true';
      if (ott) filters.ott_network = `ilike.*${ott.replace(/[,()]/g, '')}*`;

      if (category) {
        if (isValidUuid(category)) {
          filters.category_id = `eq.${category}`;
        } else {
          const { data: catRow } = await ctx.db.selectOne('categories', {
            select: 'id',
            filters: { slug: `eq.${category}` },
          });
          if (!catRow) {
            return jsonResponse({ ok: true, series: [], pagination: { page, limit, total: 0, total_pages: 0 } }, 200, FAST_PUBLIC_CACHE);
          }
          filters.category_id = `eq.${catRow.id}`;
        }
      }

      if (tag) {
        const { data: tagRow } = await ctx.db.selectOne('tags', {
          select: 'id',
          filters: { slug: `eq.${tag}` },
        });
        if (!tagRow) {
          return jsonResponse({ ok: true, series: [], pagination: { page, limit, total: 0, total_pages: 0 } }, 200, FAST_PUBLIC_CACHE);
        }
        const { data: stRows } = await ctx.db.select('series_tags', {
          select: 'series_id',
          filters: { tag_id: `eq.${tagRow.id}` },
        });
        const ids = (stRows || []).map((r) => r.series_id);
        if (ids.length === 0) {
          return jsonResponse({ ok: true, series: [], pagination: { page, limit, total: 0, total_pages: 0 } }, 200, FAST_PUBLIC_CACHE);
        }
        filters.id = `in.(${ids.join(',')})`;
      }

      let orExpr = '';
      if (q) {
        const safeQ = q.replace(/[,()]/g, ' ');
        orExpr = `(title.ilike.*${safeQ}*,description.ilike.*${safeQ}*,ott_network.ilike.*${safeQ}*,cast_names.ilike.*${safeQ}*)`;
      }

      let order = 'created_at.desc,id.desc';
      if (sort === 'popular') order = 'views_count.desc,created_at.desc';
      if (sort === 'liked') order = 'likes_count.desc,created_at.desc';

      const { data, count, error } = await ctx.db.select('series', {
        select: 'id,title,slug,description,category_id,ott_network,cast_names,release_year,language,quality,thumbnail_url,source_url,duration_seconds,episodes,is_featured,views_count,likes_count,created_at,categories(id,name,slug,is_ott_network)',
        filters,
        or: orExpr,
        order,
        limit,
        offset,
        countExact: true,
      });

      if (error) return errorResponse(error.message, 500);

      const list = (data || []).map(sanitizeSeriesForList);
      return jsonResponse(
        {
          ok: true,
          series: list,
          pagination: {
            page,
            limit,
            total: count,
            total_pages: Math.ceil(count / limit),
          },
        },
        200,
        FAST_PUBLIC_CACHE
      );
    });
  });

  // GET /api/series/:idOrSlug — Full series + ALL episodes in one place
  router.get('/api/series/:idOrSlug', async (_request, ctx) => {
    const idOrSlug = sanitizeText(ctx.params.idOrSlug, 150);
    const filterKey = isValidUuid(idOrSlug) ? 'id' : 'slug';

    const { data: item, error } = await ctx.db.selectOne('series', {
      select: '*,categories(id,name,slug,is_ott_network),series_tags(tags(id,name,slug))',
      filters: { [filterKey]: `eq.${idOrSlug}` },
    });

    if (error) return errorResponse(error.message, 500);
    if (!item || (!item.is_published && !ctx.auth?.isStaff)) {
      return errorResponse('Web series not found.', 404, 'SERIES_NOT_FOUND');
    }

    let mainStream = item.streaming_url;
    const rawEpisodes = Array.isArray(item.episodes) ? item.episodes : [];
    const missingThumb = !item.thumbnail_url || item.thumbnail_url.startsWith('/assets/images/og-cover.svg');

    if ((!mainStream && rawEpisodes.length === 0 || missingThumb) && item.source_url) {
      const resolved = await resolveFreshSeriesFromLoc(item.source_url, ctx.db, item);
      if (!mainStream && resolved?.streamUrl) mainStream = resolved.streamUrl;
      if (missingThumb && resolved?.thumbUrl) item.thumbnail_url = resolved.thumbUrl;
    }

    const payload = sanitizeSeriesForList(item);
    payload.tags = (item.series_tags || []).map((st) => st.tags).filter(Boolean);
    payload.download_url = item.download_url || '';

    const normalizedEpisodes = rawEpisodes.length > 0
      ? rawEpisodes
      : (mainStream ? [{ label: 'Full Episode', streaming_url: mainStream, download_url: item.download_url || '' }] : []);

    payload.episodes = await Promise.all(
      normalizedEpisodes.map(async (ep, idx) => {
        const sUrl = ep.streaming_url || '';
        let proxyUrl = null;
        if (item.source_url && sUrl && !isThirdPartyEmbedHost(sUrl) && !/\.(?:jpg|jpeg|png|webp|avif|gif)(?:[?#]|$)/i.test(sUrl)) {
          const tok = await signStreamToken(ctx.env, { url: sUrl, sourceUrl: item.source_url, seriesId: item.id });
          proxyUrl = `/api/media/stream?k=${encodeURIComponent(tok)}`;
        }
        return {
          label: ep.label || `Episode ${idx + 1}`,
          streaming_url: sUrl,
          proxy_stream_url: proxyUrl,
          download_url: ep.download_url || '',
        };
      })
    );

    payload.streaming_url = payload.episodes[0]?.streaming_url || mainStream || '';
    payload.proxy_stream_url = payload.episodes[0]?.proxy_stream_url || null;

    ctx.waitUntil(ctx.db.rpc('increment_series_view', { p_series_id: item.id }));

    const relatedFilters = { is_published: 'eq.true', id: `neq.${item.id}` };
    if (item.category_id) relatedFilters.category_id = `eq.${item.category_id}`;

    const { data: related } = await ctx.db.select('series', {
      select: 'id,title,slug,description,category_id,ott_network,cast_names,release_year,language,quality,thumbnail_url,source_url,duration_seconds,episodes,is_featured,views_count,likes_count,created_at,categories(id,name,slug,is_ott_network)',
      filters: relatedFilters,
      order: 'created_at.desc',
      limit: 8,
    });

    return jsonResponse({
      ok: true,
      series: payload,
      related: (related || []).map(sanitizeSeriesForList),
    });
  });

  // POST /api/series/:id/like (100% open for all visitors)
  router.post('/api/series/:id/like', async (_request, ctx) => {
    const seriesId = ctx.params.id;
    if (!isValidUuid(seriesId)) return errorResponse('Invalid series ID.');

    const { data, error } = await ctx.db.rpc('increment_series_like', { p_series_id: seriesId });
    if (error) return errorResponse(error.message, 400);

    return jsonResponse({ ok: true, likes_count: data });
  });

  // POST /api/reports (DMCA, Content Removal, Broken Link, Contact)
  router.post('/api/reports', async (request, ctx) => {
    const body = await readJson(request);
    if (!body) return errorResponse('Invalid JSON payload.');

    const reportType = sanitizeText(body.report_type || 'broken_link', 40);
    const subject = sanitizeText(body.subject || '', 180);
    const details = sanitizeText(body.details || '', 2500);
    const reporterEmail = sanitizeText(body.reporter_email || '', 150);
    const seriesId = isValidUuid(body.series_id) ? body.series_id : null;

    if (!subject || details.length < 8) {
      return errorResponse('Please provide a valid subject and details (min 8 chars).');
    }

    const { data, error } = await ctx.db.insert('reports', {
      series_id: seriesId,
      reporter_email: reporterEmail,
      report_type: reportType,
      subject,
      details,
      status: 'open',
    });

    if (error) return errorResponse(error.message, 500);

    ctx.waitUntil(
      notifyTelegramAdmins(
        ctx.env,
        `🚩 *New ${reportType.toUpperCase()} Report*\n` +
          `*Subject:* ${subject}\n` +
          (reporterEmail ? `*Email:* ${reporterEmail}\n` : '') +
          `*Details:* ${details.slice(0, 300)}`
      ).catch(() => {})
    );

    return jsonResponse({ ok: true, report: data?.[0] || null, message: 'Report submitted successfully.' });
  });

  // GET /api/categories
  router.get('/api/categories', async (request, ctx) => {
    return withEdgeCache(request, ctx, async () => {
      const { data: categories, error } = await ctx.db.select('categories', {
        filters: { is_active: 'eq.true' },
        order: 'sort_order.asc,name.asc',
      });
      if (error) return errorResponse(error.message, 500);

      const { data: publishedSeries } = await ctx.db.select('series', {
        select: 'category_id',
        filters: { is_published: 'eq.true' },
      });

      const countMap = {};
      for (const s of publishedSeries || []) {
        if (s.category_id) countMap[s.category_id] = (countMap[s.category_id] || 0) + 1;
      }

      const enriched = (categories || []).map((c) => ({
        ...c,
        series_count: countMap[c.id] || 0,
      }));

      return jsonResponse({ ok: true, categories: enriched }, 200, FAST_PUBLIC_CACHE);
    });
  });

  // GET /api/tags
  router.get('/api/tags', async (request, ctx) => {
    return withEdgeCache(request, ctx, async () => {
      const { data, error } = await ctx.db.select('tags', { order: 'name.asc', limit: 200 });
      if (error) return errorResponse(error.message, 500);
      return jsonResponse({ ok: true, tags: data || [] }, 200, FAST_PUBLIC_CACHE);
    });
  });
}
