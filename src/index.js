import { Router } from './router.js';
import { createDb } from './database.js';
import { authenticateRequest, getCorsHeaders, withSecurityHeaders } from './security.js';
import { errorResponse, isValidUuid, jsonResponse, sanitizeText } from './utils.js';
import { registerAuthRoutes } from './auth.js';
import { registerUserRoutes } from './users.js';
import { registerVideoRoutes } from './videos.js';
import { registerPremiumRoutes } from './premium.js';
import { registerPaymentRoutes } from './payments.js';
import { registerAdminRoutes } from './admin.js';
import { registerTelegramRoutes } from './telegram.js';
import { runSitemapSync } from './sitemap.js';

const router = new Router();

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeXml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function escapeAttr(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function formatDur(seconds) {
  const s = Number(seconds || 0);
  if (!s) return 'HD';
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function renderSsrVideoCard(v, idx = 99) {
  const isPrem = v.access_level === 'premium';
  const vipBadge = isPrem ? '<span class="badge badge-premium video-badge-tl">💎 VIP</span>' : '';
  const parts = Array.isArray(v.parts) ? v.parts : [];
  const partsChip = parts.length > 1 ? `<span class="video-badge-tr">${parts.length} Parts</span>` : '';
  const durLabel = formatDur(v.duration_seconds);
  const catName = v.categories?.name || 'DesiXplay';
  const safeThumb = escapeHtml(v.thumbnail_url || '/assets/images/og-cover.svg');
  let srcOrigin = '';
  if (v.source_url) {
    try { srcOrigin = new URL(v.source_url).origin; } catch {}
  }
  const safeOrigin = escapeHtml(srcOrigin);
  const href = `/watch?v=${encodeURIComponent(v.slug || v.id)}`;
  const eager = idx < 4 ? 'loading="eager" fetchpriority="high"' : 'loading="lazy"';
  const altText = `${v.title} - ${catName} HD Video | DesiXplay.site`;

  return `
    <a class="video-card" href="${href}">
      <div class="video-thumb-wrap">
        <img class="video-thumb" src="${safeThumb}" alt="${escapeHtml(altText)}" ${eager} decoding="async" onload="window.__dxThumbFit&&window.__dxThumbFit(this)" onerror="window.__dxThumbErr&&window.__dxThumbErr(this,'${safeThumb.replace(/'/g, '%27')}','${safeOrigin.replace(/'/g, '%27')}')" />
        ${vipBadge}
        ${partsChip}
        <span class="video-badge-bl">${escapeHtml(durLabel)}</span>
      </div>
      <div class="video-body">
        <div class="video-title">${escapeHtml(v.title)}</div>
        <div class="video-meta">
          <span>👁 ${Number(v.views_count || 0).toLocaleString()}</span>
          <span style="color:var(--accent-magenta);font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(catName)}</span>
        </div>
      </div>
    </a>
  `;
}

async function getSeoConfig(db) {
  try {
    const { data } = await db.selectOne('site_settings', {
      filters: { key: 'eq.seo_config' },
    });
    return data?.value || {};
  } catch {
    return {};
  }
}

router.get('/api/health', async () =>
  jsonResponse({
    ok: true,
    service: 'desixplay-worker',
    timestamp: new Date().toISOString(),
  })
);

registerAuthRoutes(router);
registerUserRoutes(router);
registerVideoRoutes(router);
registerPremiumRoutes(router);
registerPaymentRoutes(router);
registerAdminRoutes(router);
registerTelegramRoutes(router);

async function handleRobotsTxt(origin) {
  const body =
    `User-agent: *\n` +
    `Allow: /\n` +
    `Disallow: /api/\n` +
    `Disallow: /telegram/\n` +
    `Disallow: /admin\n` +
    `Disallow: /dashboard\n` +
    `Disallow: /profile\n` +
    `Disallow: /purchase\n` +
    `Sitemap: ${origin}/sitemap.xml\n`;

  return new Response(body, {
    status: 200,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'public, max-age=3600',
    },
  });
}

async function fetchPublishedVideosForSitemap(db) {
  const all = [];
  for (let page = 0; page < 3; page += 1) {
    const { data } = await db.select('videos', {
      select: 'id,slug,title,description,thumbnail_url,source_url,duration_seconds,updated_at,created_at,categories(name),video_tags(tags(name))',
      filters: { is_published: 'eq.true' },
      order: 'created_at.desc',
      limit: 1000,
      offset: page * 1000,
    });
    if (!data || data.length === 0) break;
    all.push(...data);
    if (data.length < 1000 || all.length >= 2500) break;
  }
  return all;
}

async function handleDynamicSitemap(origin, db) {
  const [videos, { data: categories }] = await Promise.all([
    fetchPublishedVideosForSitemap(db),
    db.select('categories', {
      select: 'slug,updated_at',
      filters: { is_active: 'eq.true' },
      order: 'sort_order.asc',
      limit: 200,
    }),
  ]);

  const staticPages = [
    { path: '/', priority: '1.0', freq: 'hourly' },
    { path: '/videos', priority: '0.9', freq: 'hourly' },
    { path: '/categories', priority: '0.8', freq: 'daily' },
    { path: '/premium', priority: '0.8', freq: 'weekly' },
    { path: '/contact', priority: '0.5', freq: 'monthly' },
    { path: '/terms', priority: '0.4', freq: 'monthly' },
    { path: '/privacy', priority: '0.4', freq: 'monthly' },
    { path: '/content-removal', priority: '0.4', freq: 'monthly' },
  ];

  const urlsXml = [];

  for (const p of staticPages) {
    urlsXml.push(
      `  <url>\n` +
        `    <loc>${escapeXml(origin + p.path)}</loc>\n` +
        `    <changefreq>${p.freq}</changefreq>\n` +
        `    <priority>${p.priority}</priority>\n` +
        `  </url>`
    );
  }

  for (const c of categories || []) {
    const lastmod = c.updated_at ? new Date(c.updated_at).toISOString() : '';
    urlsXml.push(
      `  <url>\n` +
        `    <loc>${escapeXml(`${origin}/videos?category=${encodeURIComponent(c.slug)}`)}</loc>\n` +
        (lastmod ? `    <lastmod>${lastmod}</lastmod>\n` : '') +
        `    <changefreq>daily</changefreq>\n` +
        `    <priority>0.7</priority>\n` +
        `  </url>`
    );
  }

  for (const v of videos) {
    const watchUrl = `${origin}/watch?v=${encodeURIComponent(v.slug || v.id)}`;
    const lastmod = v.updated_at || v.created_at ? new Date(v.updated_at || v.created_at).toISOString() : '';
    const title = escapeXml((v.title || 'DesiXplay Video').slice(0, 100));
    const desc = escapeXml((v.description || v.title || 'Watch on DesiXplay.site').slice(0, 300));
    let thumbRaw = v.thumbnail_url || '';
    if (v.source_url && thumbRaw && !thumbRaw.startsWith('/')) {
      try {
        const srcOrig = new URL(v.source_url).origin;
        thumbRaw = `${origin}/api/media/thumb?u=${encodeURIComponent(thumbRaw)}&r=${encodeURIComponent(srcOrig)}`;
      } catch {}
    } else if (thumbRaw.startsWith('/')) {
      thumbRaw = `${origin}${thumbRaw}`;
    }
    const thumb = thumbRaw ? escapeXml(thumbRaw) : '';
    const dur = Number(v.duration_seconds) > 0 ? Number(v.duration_seconds) : 0;
    const catTag = v.categories?.name ? `      <video:category>${escapeXml(v.categories.name)}</video:category>\n` : '';
    const vTags = (v.video_tags || [])
      .map((vt) => vt.tags?.name)
      .filter(Boolean)
      .slice(0, 5)
      .map((t) => `      <video:tag>${escapeXml(t)}</video:tag>\n`)
      .join('');

    urlsXml.push(
      `  <url>\n` +
        `    <loc>${escapeXml(watchUrl)}</loc>\n` +
        (lastmod ? `    <lastmod>${lastmod}</lastmod>\n` : '') +
        `    <changefreq>weekly</changefreq>\n` +
        `    <priority>0.8</priority>\n` +
        (thumb
          ? `    <video:video>\n` +
            `      <video:thumbnail_loc>${thumb}</video:thumbnail_loc>\n` +
            `      <video:title>${title}</video:title>\n` +
            `      <video:description>${desc}</video:description>\n` +
            catTag +
            vTags +
            (dur > 0 ? `      <video:duration>${dur}</video:duration>\n` : '') +
            `      <video:family_friendly>no</video:family_friendly>\n` +
            `    </video:video>\n`
          : '') +
        `  </url>`
    );
  }

  const xml =
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"\n` +
    `        xmlns:video="http://www.google.com/schemas/sitemap-video/1.1">\n` +
    `${urlsXml.join('\n')}\n` +
    `</urlset>`;

  return new Response(xml, {
    status: 200,
    headers: {
      'Content-Type': 'application/xml; charset=utf-8',
      'Cache-Control': 'public, max-age=1800, s-maxage=3600',
    },
  });
}

async function handleSsrHomePage(request, baseOrigin, env) {
  const assetRes = await env.ASSETS.fetch(request);
  if (assetRes.status !== 200 || !(assetRes.headers.get('content-type') || '').includes('text/html')) {
    return assetRes;
  }

  try {
    const db = createDb(env);
    const [{ data: videos, count }, { data: categories }, seoCfg] = await Promise.all([
      db.select('videos', {
        select: 'id,title,slug,thumbnail_url,source_url,duration_seconds,quality,access_level,views_count,parts,categories(id,name,slug)',
        filters: { is_published: 'eq.true' },
        order: 'created_at.desc,id.desc',
        limit: 24,
        countExact: true,
      }),
      db.select('categories', {
        select: 'id,name,slug,is_premium_only',
        filters: { is_active: 'eq.true' },
        order: 'sort_order.asc,name.asc',
        limit: 40,
      }),
      getSeoConfig(db),
    ]);

    const homeSeo = seoCfg?.pages?.home || {};
    const seoTitle = homeSeo.title || 'DesiXplay.site — Free Hindi Web Series, Bold Shorts & HD Videos';
    const seoDesc = homeSeo.description || 'Watch free HD Hindi web series, Desi vertical shorts, romantic drama, uncut originals, and exclusive VIP videos streaming fast on DesiXplay.site.';
    const seoKeywords = homeSeo.keywords || 'DesiXplay, DesiXplay.site, Hindi Web Series, Desi Shorts, Romantic HD Clips, Uncut Originals, Indian Couple Drama, South HD Reels';

    const catsHtml =
      '<a href="/videos" class="pill-btn active">All Videos</a>' +
      (categories || [])
        .map(
          (c) =>
            `<a href="/videos?category=${encodeURIComponent(c.slug)}" class="pill-btn">${c.is_premium_only ? '💎 ' : ''}${escapeHtml(c.name)}</a>`
        )
        .join('');

    const cardsHtml = (videos || []).map((v, idx) => renderSsrVideoCard(v, idx)).join('');

    const websiteSchema = JSON.stringify({
      '@context': 'https://schema.org',
      '@type': 'WebSite',
      name: 'DesiXplay.site',
      alternateName: 'DesiXplay',
      url: `${baseOrigin}/`,
      potentialAction: {
        '@type': 'SearchAction',
        target: `${baseOrigin}/videos?q={search_term_string}`,
        'query-input': 'required name=search_term_string',
      },
    }).replace(/</g, '\\u003c');

    const itemListJsonLd = JSON.stringify({
      '@context': 'https://schema.org',
      '@type': 'CollectionPage',
      name: seoTitle,
      url: `${baseOrigin}/`,
      description: seoDesc,
      mainEntity: {
        '@type': 'ItemList',
        numberOfItems: count || (videos || []).length,
        itemListElement: (videos || []).slice(0, 12).map((v, i) => ({
          '@type': 'ListItem',
          position: i + 1,
          url: `${baseOrigin}/watch?v=${encodeURIComponent(v.slug || v.id)}`,
          name: v.title,
        })),
      },
    }).replace(/</g, '\\u003c');

    const rewritten = new HTMLRewriter()
      .on('title', { element(el) { el.setInnerContent(seoTitle); } })
      .on('meta[name="description"]', { element(el) { el.setAttribute('content', seoDesc); } })
      .on('meta[name="keywords"]', { element(el) { el.setAttribute('content', seoKeywords); } })
      .on('head', {
        element(el) {
          el.append(
            `<script type="application/ld+json">${websiteSchema}</script>\n` +
            `<script type="application/ld+json">${itemListJsonLd}</script>\n`,
            { html: true }
          );
        },
      })
      .on('#home-categories', {
        element(el) {
          el.setAttribute('data-ssr', '1');
          el.setInnerContent(catsHtml, { html: true });
        },
      })
      .on('#latest-videos-grid', {
        element(el) {
          el.setAttribute('data-ssr', '1');
          if (cardsHtml) el.setInnerContent(cardsHtml, { html: true });
        },
      })
      .transform(assetRes);

    const headers = new Headers(rewritten.headers);
    headers.set('Cache-Control', 'public, max-age=5, s-maxage=10');
    return new Response(rewritten.body, { status: 200, headers });
  } catch {
    return assetRes;
  }
}

async function handleSsrWatchPage(request, url, baseOrigin, env) {
  const assetRes = await env.ASSETS.fetch(request);
  if (assetRes.status !== 200 || !(assetRes.headers.get('content-type') || '').includes('text/html')) {
    return assetRes;
  }

  const slugOrId = sanitizeText(url.searchParams.get('v') || '', 150);
  if (!slugOrId) return assetRes;

  try {
    const db = createDb(env);
    const filterKey = isValidUuid(slugOrId) ? 'id' : 'slug';
    const { data: video } = await db.selectOne('videos', {
      select: 'id,title,slug,description,thumbnail_url,source_url,duration_seconds,is_published,created_at,categories(name,slug),video_tags(tags(name,slug))',
      filters: { [filterKey]: `eq.${slugOrId}`, is_published: 'eq.true' },
    });

    if (!video) return assetRes;

    const catName = video.categories?.name || 'Videos';
    const catSlug = video.categories?.slug || '';
    const seoTitle = `${video.title} — Watch HD on DesiXplay.site`;
    const seoDesc = sanitizeText(
      video.description || `Watch ${video.title} (${catName}) streaming free in HD on DesiXplay.site.`,
      160
    );
    const tagObjs = (video.video_tags || []).map((vt) => vt.tags).filter(Boolean);
    const seoKeywords = [video.title, catName, ...tagObjs.map((t) => t.name), 'DesiXplay', 'DesiXplay.site', 'Hindi Web Series', 'HD Streaming']
      .filter(Boolean)
      .join(', ');
    const canonicalUrl = `${baseOrigin}/watch?v=${encodeURIComponent(video.slug || video.id)}`;

    let seoImage = video.thumbnail_url || `${baseOrigin}/assets/images/og-cover.svg`;
    if (video.source_url && video.thumbnail_url) {
      try {
        const srcOrig = new URL(video.source_url).origin;
        seoImage = `${baseOrigin}/api/media/thumb?u=${encodeURIComponent(video.thumbnail_url)}&r=${encodeURIComponent(srcOrig)}`;
      } catch {}
    }

    const breadcrumbItems = [
      { '@type': 'ListItem', position: 1, name: 'Home', item: `${baseOrigin}/` },
      ...(catSlug
        ? [{ '@type': 'ListItem', position: 2, name: catName, item: `${baseOrigin}/videos?category=${encodeURIComponent(catSlug)}` }]
        : [{ '@type': 'ListItem', position: 2, name: 'Videos', item: `${baseOrigin}/videos` }]),
      { '@type': 'ListItem', position: 3, name: video.title, item: canonicalUrl },
    ];

    const breadcrumbJsonLd = JSON.stringify({
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: breadcrumbItems,
    }).replace(/</g, '\\u003c');

    const videoJsonLd = JSON.stringify({
      '@context': 'https://schema.org',
      '@type': 'VideoObject',
      name: video.title,
      description: seoDesc,
      thumbnailUrl: [seoImage],
      uploadDate: video.created_at || new Date().toISOString(),
      ...(Number(video.duration_seconds) > 0 ? { duration: `PT${Number(video.duration_seconds)}S` } : {}),
    }).replace(/</g, '\\u003c');

    const breadcrumbHtml =
      `<a href="/">Home</a> <span class="breadcrumb-sep">›</span> ` +
      (catSlug
        ? `<a href="/videos?category=${encodeURIComponent(catSlug)}">${escapeHtml(catName)}</a>`
        : `<a href="/videos">Videos</a>`) +
      ` <span class="breadcrumb-sep">›</span> <span>${escapeHtml(video.title)}</span>`;

    const tagsHtml = tagObjs
      .map((t) => `<a href="/videos?tag=${encodeURIComponent(t.slug)}" class="badge badge-purple">#${escapeHtml(t.name)}</a>`)
      .join(' ');

    const extraHeadTags =
      `<meta name="keywords" content="${escapeAttr(seoKeywords)}" />\n` +
      `<meta property="og:title" content="${escapeAttr(seoTitle)}" />\n` +
      `<meta property="og:description" content="${escapeAttr(seoDesc)}" />\n` +
      `<meta property="og:image" content="${escapeAttr(seoImage)}" />\n` +
      `<meta property="og:url" content="${escapeAttr(canonicalUrl)}" />\n` +
      `<meta name="twitter:card" content="summary_large_image" />\n` +
      `<meta name="twitter:title" content="${escapeAttr(seoTitle)}" />\n` +
      `<meta name="twitter:description" content="${escapeAttr(seoDesc)}" />\n` +
      `<meta name="twitter:image" content="${escapeAttr(seoImage)}" />\n` +
      `<link rel="canonical" href="${escapeAttr(canonicalUrl)}" />\n` +
      `<script id="dx-breadcrumb-jsonld" type="application/ld+json">${breadcrumbJsonLd}</script>\n` +
      `<script id="dx-video-jsonld" type="application/ld+json">${videoJsonLd}</script>\n`;

    const rewritten = new HTMLRewriter()
      .on('title', { element(el) { el.setInnerContent(seoTitle); } })
      .on('meta[name="description"]', { element(el) { el.setAttribute('content', seoDesc); } })
      .on('head', { element(el) { el.append(extraHeadTags, { html: true }); } })
      .on('#watch-breadcrumb', { element(el) { el.setInnerContent(breadcrumbHtml, { html: true }); } })
      .on('#watch-title', { element(el) { el.setInnerContent(video.title); } })
      .on('#watch-desc', { element(el) { el.setInnerContent(video.description || seoDesc); } })
      .on('#watch-tags', { element(el) { if (tagsHtml) el.setInnerContent(tagsHtml, { html: true }); } })
      .transform(assetRes);

    const headers = new Headers(rewritten.headers);
    headers.set('Cache-Control', 'public, max-age=120, s-maxage=300');
    return new Response(rewritten.body, { status: 200, headers });
  } catch {
    return assetRes;
  }
}

async function handleSsrVideosPage(request, url, baseOrigin, env) {
  const assetRes = await env.ASSETS.fetch(request);
  if (assetRes.status !== 200 || !(assetRes.headers.get('content-type') || '').includes('text/html')) {
    return assetRes;
  }

  const catSlug = sanitizeText(url.searchParams.get('category') || '', 80);
  const tagSlug = sanitizeText(url.searchParams.get('tag') || '', 80);
  const pageNum = Number.parseInt(url.searchParams.get('page') || '1', 10) || 1;

  try {
    const db = createDb(env);
    const seoCfg = await getSeoConfig(db);
    const videosPageCfg = seoCfg?.pages?.videos || {};

    let seoTitle = videosPageCfg.title || 'Video Library — DesiXplay.site';
    let seoDesc = videosPageCfg.description || 'Explore all free and VIP HD Hindi web series, shorts, and exclusive videos on DesiXplay.site.';
    let seoKeywords = videosPageCfg.keywords || 'DesiXplay videos, Hindi web series, Desi shorts, HD streaming';
    let heading = '🎬 Video Library';
    let canonicalUrl = `${baseOrigin}/videos`;
    let breadcrumbHtml = `<a href="/">Home</a> <span class="breadcrumb-sep">›</span> <span>Videos</span>`;
    const bcItems = [
      { '@type': 'ListItem', position: 1, name: 'Home', item: `${baseOrigin}/` },
      { '@type': 'ListItem', position: 2, name: 'Videos', item: `${baseOrigin}/videos` },
    ];

    if (catSlug) {
      const { data: cat } = await db.selectOne('categories', {
        select: 'name,slug,description',
        filters: { slug: `eq.${catSlug}`, is_active: 'eq.true' },
      });
      if (cat) {
        const customCat = seoCfg?.categories?.[cat.slug] || {};
        seoTitle = customCat.title || `${cat.name} HD Videos — DesiXplay.site`;
        seoDesc = sanitizeText(customCat.description || cat.description || `Watch ${cat.name} HD clips, shorts, and full episodes on DesiXplay.site.`, 160);
        seoKeywords = customCat.keywords || `${cat.name}, ${cat.name} HD, DesiXplay, Hindi Web Series`;
        heading = `🎬 ${cat.name} Videos`;
        canonicalUrl = `${baseOrigin}/videos?category=${encodeURIComponent(cat.slug)}`;
        breadcrumbHtml = `<a href="/">Home</a> <span class="breadcrumb-sep">›</span> <a href="/categories">Categories</a> <span class="breadcrumb-sep">›</span> <span>${escapeHtml(cat.name)}</span>`;
        bcItems.push({ '@type': 'ListItem', position: 3, name: cat.name, item: canonicalUrl });
      }
    } else if (tagSlug) {
      seoTitle = `#${tagSlug} Videos — DesiXplay.site`;
      seoDesc = `Watch tagged #${tagSlug} HD videos and shorts on DesiXplay.site.`;
      heading = `🏷 #${tagSlug} Videos`;
      canonicalUrl = `${baseOrigin}/videos?tag=${encodeURIComponent(tagSlug)}`;
      breadcrumbHtml = `<a href="/">Home</a> <span class="breadcrumb-sep">›</span> <a href="/videos">Videos</a> <span class="breadcrumb-sep">›</span> <span>#${escapeHtml(tagSlug)}</span>`;
      bcItems.push({ '@type': 'ListItem', position: 3, name: `#${tagSlug}`, item: canonicalUrl });
    }

    if (pageNum > 1) {
      seoTitle = `${seoTitle} (Page ${pageNum})`;
      canonicalUrl += (canonicalUrl.includes('?') ? '&' : '?') + `page=${pageNum}`;
    }

    const bcJsonLd = JSON.stringify({
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: bcItems,
    }).replace(/</g, '\\u003c');

    const rewritten = new HTMLRewriter()
      .on('title', { element(el) { el.setInnerContent(seoTitle); } })
      .on('meta[name="description"]', { element(el) { el.setAttribute('content', seoDesc); } })
      .on('meta[name="keywords"]', { element(el) { el.setAttribute('content', seoKeywords); } })
      .on('link[rel="canonical"]', { element(el) { el.setAttribute('href', canonicalUrl); } })
      .on('head', {
        element(el) {
          el.append(`<script type="application/ld+json">${bcJsonLd}</script>\n`, { html: true });
        },
      })
      .on('#videos-breadcrumb', { element(el) { el.setInnerContent(breadcrumbHtml, { html: true }); } })
      .on('h1.section-title', { element(el) { el.setInnerContent(heading); } })
      .transform(assetRes);

    const headers = new Headers(rewritten.headers);
    headers.set('Cache-Control', 'public, max-age=60, s-maxage=120');
    return new Response(rewritten.body, { status: 200, headers });
  } catch {
    return assetRes;
  }
}

async function handleSsrStaticSeoPage(request, pageKey, env) {
  const assetRes = await env.ASSETS.fetch(request);
  if (assetRes.status !== 200 || !(assetRes.headers.get('content-type') || '').includes('text/html')) {
    return assetRes;
  }

  try {
    const db = createDb(env);
    const seoCfg = await getSeoConfig(db);
    const pageMeta = seoCfg?.pages?.[pageKey] || {};
    if (!pageMeta.title && !pageMeta.description && !pageMeta.keywords) {
      return assetRes;
    }

    let rewriter = new HTMLRewriter();
    if (pageMeta.title) rewriter = rewriter.on('title', { element(el) { el.setInnerContent(pageMeta.title); } });
    if (pageMeta.description) rewriter = rewriter.on('meta[name="description"]', { element(el) { el.setAttribute('content', pageMeta.description); } });
    if (pageMeta.keywords) rewriter = rewriter.on('meta[name="keywords"]', { element(el) { el.setAttribute('content', pageMeta.keywords); } });

    const rewritten = rewriter.transform(assetRes);
    const headers = new Headers(rewritten.headers);
    headers.set('Cache-Control', 'public, max-age=60, s-maxage=120');
    return new Response(rewritten.body, { status: 200, headers });
  } catch {
    return assetRes;
  }
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const baseOrigin = env.SITE_URL ? env.SITE_URL.replace(/\/+$/, '') : url.origin;
    const corsHeaders = getCorsHeaders(request, env);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    if (url.pathname === '/robots.txt') {
      return handleRobotsTxt(baseOrigin);
    }

    if (url.pathname === '/sitemap.xml') {
      try {
        const db = createDb(env);
        return await handleDynamicSitemap(baseOrigin, db);
      } catch {
        return new Response(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"></urlset>`, {
          status: 200,
          headers: { 'Content-Type': 'application/xml; charset=utf-8' },
        });
      }
    }

    if (url.pathname === '/' || url.pathname === '/index' || url.pathname === '/index.html') {
      return handleSsrHomePage(request, baseOrigin, env);
    }

    if (url.pathname === '/watch' || url.pathname === '/watch.html') {
      return handleSsrWatchPage(request, url, baseOrigin, env);
    }

    if (url.pathname === '/videos' || url.pathname === '/videos.html') {
      return handleSsrVideosPage(request, url, baseOrigin, env);
    }

    if (url.pathname === '/categories' || url.pathname === '/categories.html') {
      return handleSsrStaticSeoPage(request, 'categories', env);
    }

    if (url.pathname === '/premium' || url.pathname === '/premium.html') {
      return handleSsrStaticSeoPage(request, 'premium', env);
    }

    if (url.pathname.startsWith('/api/') || url.pathname === '/telegram/webhook') {
      try {
        const db = createDb(env);
        const auth = url.pathname.startsWith('/api/')
          ? await authenticateRequest(request, db)
          : null;

        const response = await router.handle(request, {
          env,
          db,
          auth,
          waitUntil: (promise) => ctx.waitUntil(promise),
        });

        return withSecurityHeaders(response, corsHeaders);
      } catch (err) {
        console.error('Worker unhandled error:', err);
        const errResp = errorResponse(
          err?.message || 'Internal server error.',
          500,
          'INTERNAL_ERROR'
        );
        return withSecurityHeaders(errResp, corsHeaders);
      }
    }

    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }

    return errorResponse('Not found.', 404, 'NOT_FOUND');
  },

  async scheduled(_event, env, ctx) {
    ctx.waitUntil(
      (async () => {
        try {
          const db = createDb(env);
          const origin = env.SITE_URL ? env.SITE_URL.replace(/\/+$/, '') : 'https://desixplay.site';
          const [{ data: expData }, syncRes] = await Promise.all([
            db.rpc('expire_overdue_memberships', {}),
            runSitemapSync(db, { force: false, origin }),
          ]);
          console.log('Scheduled tasks:', { expData, syncRes });
        } catch (err) {
          console.error('Scheduled cron error:', err);
        }
      })()
    );
  },
};
