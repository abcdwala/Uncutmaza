import { apiFetch, initApp, renderSeriesCard, escapeHtml, showToast, formatDate } from './app.js';

const EMBED_HOST_PATTERNS = [
  'streamta.', 'streamtape.', 'strtape.', 'strtpe.', 'strcloud.', 'stape.',
  'streamtapeadblock.', 'strtapeadblock.', 'tapewithadblock.', 'adblockeronstape.',
  'tapepops.', 'watchadsontape.', 'tapeadsenjoyer.',
  'dood.', 'd000d.', 'do0od.', 'ds2play.', 'doods.', 'dooood.', 'myvidplay.',
  'filemoon.', 'moonplayer.', 'byse.',
  'vidhide.', 'vidhidepro.', 'vidhidevip.', 'dhtpre.', 'peytonepre.',
  'streamwish.', 'wishfast.', 'awish.', 'dwish.', 'flaswish.', 'wishembed.', 'hlswish.',
  'mixdrop.', 'mdy48tn97.', 'mixdroop.',
  'voe.sx', 'voe-', 'audinifer.', 'alejandro.',
  'upstream.', 'upns.', 'lulustream.', 'lulu.', 'luluvdo.',
  'vtube.', 'vidmoly.', 'vidguard.', 'vembed.', 'vgfplay.', 'listeamed.', 'bembed.',
  'streamlare.', 'slmaxed.', 'sltube.', 'abyss.to', 'abysscdn.', 'short.ink', 'hydrax.',
  'ok.ru', 'odnoklassniki.ru', 'vk.com/video', 'vkvideo.ru',
  'dailymotion.com', 'dai.ly', 'vimeo.com', 'youtube.com', 'youtu.be', 'youtube-nocookie.com',
  'rumble.com', 'bitchute.com', 'odysee.com', 'mediadelivery.net', 'cloudflarestream.com',
  'videodelivery.net', 'jwplayer.', 'jwplatform.', 'kinescope.io', 'mega.nz/embed', 'drive.google.com',
];

const WATERMARK_HTML = `<div class="player-watermark" aria-hidden="true">UncutMoza</div>`;

function isKnownEmbedHost(url) {
  const lower = String(url || '').toLowerCase();
  if (lower.startsWith('/api/media/stream') || lower.includes('/dl/')) return false;
  return EMBED_HOST_PATTERNS.some((h) => lower.includes(h));
}

function isDirectMediaUrl(url) {
  if (isKnownEmbedHost(url)) return false;
  const lower = String(url || '').toLowerCase();
  if (lower.startsWith('/api/media/stream') || lower.includes('/dl/')) return true;
  return /\.(mp4|m3u8|webm|ogg|mov)(\?.*)?$/i.test(lower);
}

function normalizeEmbedUrl(rawUrl) {
  const trimmed = String(rawUrl || '').trim();
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return trimmed;
  }

  const host = parsed.hostname.toLowerCase();
  const path = parsed.pathname;

  if (/streamta\.|streamtape\.|strtape\.|strtpe\.|strcloud\.|stape\.|tapepops\.|watchadsontape\.|tapeadsenjoyer\.|tapewithadblock\.|adblockeronstape\.|streamtapeadblock\.|strtapeadblock\./i.test(host)) {
    const match = path.match(/^\/(?:v|e)\/([^/]+)/i);
    if (match && match[1]) {
      parsed.pathname = `/e/${match[1]}`;
      return parsed.toString();
    }
    parsed.pathname = path.replace(/^\/v\//i, '/e/');
    return parsed.toString();
  }

  if (/dood\.|d000d\.|do0od\.|ds2play\.|doods\.|dooood\.|myvidplay\./i.test(host)) {
    parsed.pathname = path.replace(/^\/d\//i, '/e/');
    return parsed.toString();
  }

  if (/filemoon\.|moonplayer\.|byse\.|vidhide\.|vidhidepro\.|vidhidevip\.|dhtpre\.|peytonepre\.|streamwish\.|wishfast\.|awish\.|dwish\.|flaswish\.|wishembed\.|hlswish\.|lulu\.|lulustream\.|luluvdo\.|mixdrop\.|mdy48tn97\.|mixdroop\./i.test(host)) {
    parsed.pathname = path.replace(/^\/(f|d|v)\//i, '/e/');
    return parsed.toString();
  }

  if (/voe\.sx|voe-|audinifer\.|alejandro\./i.test(host) && !path.startsWith('/e/')) {
    parsed.pathname = `/e${path.startsWith('/') ? path : `/${path}`}`;
    return parsed.toString();
  }

  if (/upstream\.to|upns\./i.test(host) && path.startsWith('/d/')) {
    const id = path.replace(/^\/d\//i, '').replace(/\.html$/i, '');
    parsed.pathname = `/embed-${id}.html`;
    return parsed.toString();
  }

  if (host.includes('dailymotion.com') && path.startsWith('/video/')) {
    parsed.pathname = `/embed${path}`;
    return parsed.toString();
  }
  if (host === 'dai.ly' || host === 'www.dai.ly') {
    return `https://www.dailymotion.com/embed/video/${path.replace(/^\//, '')}`;
  }
  if ((host === 'vimeo.com' || host === 'www.vimeo.com') && /^\/\d+/.test(path)) {
    return `https://player.vimeo.com/video/${path.replace(/^\//, '').split('/')[0]}`;
  }
  if ((host.includes('ok.ru') || host.includes('odnoklassniki.ru')) && path.startsWith('/video/')) {
    parsed.pathname = path.replace(/^\/video\//i, '/videoembed/');
    return parsed.toString();
  }
  if (host.includes('youtube.com') && path === '/watch') {
    const vid = parsed.searchParams.get('v');
    if (vid) return `https://www.youtube-nocookie.com/embed/${vid}`;
  }
  if (host === 'youtu.be') {
    const vid = path.replace(/^\//, '');
    if (vid) return `https://www.youtube-nocookie.com/embed/${vid}`;
  }
  if (host.includes('drive.google.com') && path.includes('/file/d/')) {
    parsed.pathname = path.replace(/\/(view|edit)$/i, '/preview');
    return parsed.toString();
  }

  return parsed.toString();
}

function isEmbedPlayerUrl(url) {
  if (isKnownEmbedHost(url)) return true;
  if (isDirectMediaUrl(url)) return false;
  const lower = String(url || '').toLowerCase();
  return ['/e/', '/embed/', '/embed-', '/videoembed/', '/watch/', '/play/', '/player/', '/iframe/', '/preview', 'player.', 'embed.', 'iframe.'].some(
    (p) => lower.includes(p)
  );
}

function updateSeoForSeries(s, resolvedThumb, epCount) {
  const title = `${s.title} (${epCount > 1 ? `All ${epCount} Episodes` : 'Full HD'}) — UncutMoza`;
  const desc = (s.description || `Watch and download ${s.title} all episodes free in HD on UncutMoza.`).slice(0, 160);
  document.title = title;

  const setMeta = (selector, attr, val) => {
    let el = document.querySelector(selector);
    if (!el) {
      el = document.createElement('meta');
      if (selector.includes('property=')) el.setAttribute('property', selector.match(/property="([^"]+)"/)[1]);
      else if (selector.includes('name=')) el.setAttribute('name', selector.match(/name="([^"]+)"/)[1]);
      document.head.appendChild(el);
    }
    el.setAttribute(attr, val);
  };

  setMeta('meta[name="description"]', 'content', desc);
  setMeta('meta[property="og:title"]', 'content', title);
  setMeta('meta[property="og:description"]', 'content', desc);
  if (resolvedThumb) setMeta('meta[property="og:image"]', 'content', resolvedThumb);

  let canonical = document.querySelector('link[rel="canonical"]');
  if (!canonical) {
    canonical = document.createElement('link');
    canonical.setAttribute('rel', 'canonical');
    document.head.appendChild(canonical);
  }
  canonical.setAttribute('href', `${window.location.origin}/watch?v=${encodeURIComponent(s.slug || s.id)}`);

  const oldLd = document.getElementById('um-series-jsonld');
  if (oldLd) oldLd.remove();
  const ld = document.createElement('script');
  ld.id = 'um-series-jsonld';
  ld.type = 'application/ld+json';
  ld.textContent = JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'TVSeries',
    name: s.title,
    description: desc,
    image: resolvedThumb || '',
    numberOfEpisodes: epCount,
    inLanguage: s.language || 'Hindi',
    datePublished: s.created_at || new Date().toISOString(),
  });
  document.head.appendChild(ld);
}

function attachVideoSource(videoEl, url, onPlaybackError, forceHls = false) {
  videoEl.addEventListener('error', () => {
    if (typeof onPlaybackError === 'function') onPlaybackError();
  });

  if (forceHls || url.toLowerCase().includes('.m3u8')) {
    if (videoEl.canPlayType('application/vnd.apple.mpegurl')) {
      videoEl.src = url;
    } else {
      const script = document.createElement('script');
      script.src = 'https://cdn.jsdelivr.net/npm/hls.js@1.5.17/dist/hls.min.js';
      script.onload = () => {
        if (window.Hls && window.Hls.isSupported()) {
          const hls = new window.Hls();
          hls.loadSource(url);
          hls.attachMedia(videoEl);
          hls.on(window.Hls.Events.ERROR, (_evt, data) => {
            if (data?.fatal && typeof onPlaybackError === 'function') onPlaybackError();
          });
        } else {
          videoEl.src = url;
        }
      };
      document.head.appendChild(script);
    }
  } else {
    const source = document.createElement('source');
    source.src = url;
    if (!url.toLowerCase().includes('.mkv') && !url.toLowerCase().includes('.webm')) {
      source.type = 'video/mp4';
    }
    videoEl.appendChild(source);
    videoEl.load();
  }
}

function renderPlayableStream(playerBox, rawUrl, thumbUrl, proxyUrl = null) {
  const playUrl = proxyUrl || rawUrl;
  if (!playUrl) {
    playerBox.innerHTML = `
      <div class="player-shell">
        <div class="player-lock-overlay">
          <span class="badge badge-danger">⚠️ STREAM UNAVAILABLE</span>
          <h3>No Episode Stream Link Available</h3>
        </div>
      </div>
    `;
    return;
  }

  if (!proxyUrl && isEmbedPlayerUrl(rawUrl)) {
    const embedUrl = normalizeEmbedUrl(rawUrl);
    playerBox.innerHTML = `
      <div class="player-shell" id="active-player-shell">
        ${WATERMARK_HTML}
        <iframe
          src="${escapeHtml(embedUrl)}"
          allowfullscreen
          webkitallowfullscreen
          mozallowfullscreen
          allow="autoplay; fullscreen; encrypted-media; picture-in-picture"
          referrerpolicy="no-referrer"
          loading="lazy"
          style="width:100%;height:100%;border:0;background:#000;"
        ></iframe>
      </div>
    `;
    return;
  }

  const isHls = String(rawUrl || '').toLowerCase().includes('.m3u8');
  playerBox.innerHTML = `
    <div class="player-shell" id="active-player-shell">
      ${WATERMARK_HTML}
      <video id="um-video-player" controls playsinline poster="${escapeHtml(thumbUrl)}"></video>
    </div>
  `;
  const videoEl = document.getElementById('um-video-player');
  attachVideoSource(videoEl, playUrl, () => {
    const shell = document.getElementById('active-player-shell');
    if (!shell) return;
    shell.innerHTML = `
      <div class="player-lock-overlay">
        <span class="badge badge-danger">⚠️ STREAM UNAVAILABLE</span>
        <h3>Unable to Play Episode</h3>
        <p style="color:var(--text-secondary);max-width:440px;font-size:0.9rem;">
          This episode link may have expired. Switch to another episode below or report a broken link.
        </p>
      </div>
    `;
  }, isHls);
}

export async function initWatchPage() {
  const slugOrId = new URLSearchParams(window.location.search).get('v');
  const titleEl = document.getElementById('watch-title');
  const bcEl = document.getElementById('watch-breadcrumb');
  const playerBox = document.getElementById('player-container');
  const episodesBar = document.getElementById('watch-episodes-bar');
  const metaEl = document.getElementById('watch-meta');
  const descEl = document.getElementById('watch-desc');
  const extraInfoEl = document.getElementById('watch-extra-info');
  const tagsEl = document.getElementById('watch-tags');
  const relatedEl = document.getElementById('related-series');

  if (!slugOrId) {
    await initApp();
    playerBox.innerHTML = '<div class="empty-state">No web series selected. <a href="/videos" style="color:var(--accent-bright);">Browse All Series</a></div>';
    return;
  }

  try {
    const [, res] = await Promise.all([
      initApp(),
      apiFetch(`/api/series/${encodeURIComponent(slugOrId)}`),
    ]);

    const s = res.series;
    const posterUrl = s.source_origin && s.thumbnail_url
      ? `/api/media/thumb?u=${encodeURIComponent(s.thumbnail_url)}&r=${encodeURIComponent(s.source_origin)}`
      : (s.thumbnail_url || '/assets/images/og-cover.svg');

    const episodes = Array.isArray(s.episodes) && s.episodes.length > 0
      ? s.episodes
      : [{ label: 'Full Episode', streaming_url: s.streaming_url, proxy_stream_url: s.proxy_stream_url, download_url: s.download_url || '' }];

    updateSeoForSeries(s, posterUrl, episodes.length);
    titleEl.textContent = s.title;

    if (bcEl) {
      const catSlug = s.category?.slug || '';
      const catName = s.category?.name || s.ott_network || 'Web Series';
      bcEl.innerHTML =
        `<a href="/">Home</a> <span class="breadcrumb-sep">›</span> ` +
        (catSlug ? `<a href="/videos?category=${encodeURIComponent(catSlug)}">${escapeHtml(catName)}</a>` : `<a href="/videos">Web Series</a>`) +
        ` <span class="breadcrumb-sep">›</span> <span>${escapeHtml(s.title)}</span>`;
    }

    let currentEp = episodes[0];
    renderPlayableStream(playerBox, currentEp.streaming_url, posterUrl, currentEp.proxy_stream_url || null);

    if (episodesBar) {
      episodesBar.classList.remove('hidden');
      episodesBar.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:10px;">
          <strong style="font-size:0.9rem;">📺 All Episodes (${episodes.length}) — Watch in One Place</strong>
          <span style="font-size:0.78rem;color:var(--text-secondary);">Tap any episode to switch instantly</span>
        </div>
        <div class="episode-grid" id="episodes-btn-group">
          ${episodes
            .map(
              (ep, idx) => `
              <button type="button" class="ep-btn ${idx === 0 ? 'active' : ''}" data-ep-idx="${idx}">
                ${idx === 0 ? '▶ ' : ''}${escapeHtml(ep.label || `Episode ${idx + 1}`)}
              </button>
            `
            )
            .join('')}
        </div>
      `;

      document.getElementById('episodes-btn-group')?.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-ep-idx]');
        if (!btn) return;
        const idx = Number.parseInt(btn.dataset.epIdx, 10);
        const chosen = episodes[idx];
        if (!chosen?.streaming_url) return;

        currentEp = chosen;
        document.querySelectorAll('#episodes-btn-group .ep-btn').forEach((b, bIdx) => {
          b.classList.toggle('active', bIdx === idx);
          const lbl = episodes[bIdx]?.label || `Episode ${bIdx + 1}`;
          b.textContent = `${bIdx === idx ? '▶ ' : ''}${lbl}`;
        });

        renderPlayableStream(playerBox, chosen.streaming_url, posterUrl, chosen.proxy_stream_url || null);
        const dlBtn = document.getElementById('watch-download-btn');
        if (dlBtn) {
          const nextDl = chosen.download_url || s.download_url || '';
          if (nextDl) {
            dlBtn.href = nextDl;
            dlBtn.classList.remove('hidden');
          } else {
            dlBtn.classList.add('hidden');
          }
        }
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
    }

    const activeDlUrl = currentEp.download_url || s.download_url || '';
    metaEl.innerHTML = `
      <div style="display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:space-between;">
        <div style="display:flex;flex-wrap:wrap;gap:7px;align-items:center;">
          <span class="badge badge-free">Free HD</span>
          ${s.ott_network ? `<a href="/videos?ott=${encodeURIComponent(s.ott_network)}" class="badge badge-ott">${escapeHtml(s.ott_network)}</a>` : ''}
          ${s.category ? `<a href="/videos?category=${encodeURIComponent(s.category.slug)}" class="badge badge-ott">${escapeHtml(s.category.name)}</a>` : ''}
          <span style="color:var(--text-secondary);font-size:0.84rem;">👁 ${Number(s.views_count || 0).toLocaleString()} views • ${formatDate(s.created_at)}</span>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button id="wm-fullscreen-btn" class="btn btn-secondary btn-sm">⛶ Fullscreen</button>
          <button id="like-btn" class="btn btn-secondary btn-sm">❤️ Like (<span id="like-count">${s.likes_count || 0}</span>)</button>
          <a id="watch-download-btn" href="${escapeHtml(activeDlUrl || '#')}" target="_blank" rel="noopener" class="btn btn-primary btn-sm ${activeDlUrl ? '' : 'hidden'}">⬇️ Download</a>
          <button id="open-report-btn" class="btn btn-danger btn-sm">🚩 Report / DMCA</button>
        </div>
      </div>
    `;

    document.getElementById('wm-fullscreen-btn')?.addEventListener('click', () => {
      const shell = document.getElementById('active-player-shell');
      const vid = document.getElementById('um-video-player');
      if (!shell) return;
      if (document.fullscreenElement || document.webkitFullscreenElement) {
        (document.exitFullscreen || document.webkitExitFullscreen)?.call(document);
      } else if (shell.requestFullscreen) {
        shell.requestFullscreen().catch(() => {
          if (vid?.webkitEnterFullscreen) vid.webkitEnterFullscreen();
        });
      } else if (shell.webkitRequestFullscreen) {
        shell.webkitRequestFullscreen();
      } else if (vid?.webkitEnterFullscreen) {
        vid.webkitEnterFullscreen();
      }
    });

    descEl.textContent = s.description || `Watch and download ${s.title} all episodes free in HD on UncutMoza.`;

    if (extraInfoEl) {
      const bits = [];
      if (s.ott_network) bits.push(`<strong>OTT Network:</strong> ${escapeHtml(s.ott_network)}`);
      if (s.language) bits.push(`<strong>Language:</strong> ${escapeHtml(s.language)}`);
      if (s.release_year) bits.push(`<strong>Year:</strong> ${escapeHtml(String(s.release_year))}`);
      if (s.cast_names) bits.push(`<strong>Cast:</strong> ${escapeHtml(s.cast_names)}`);
      bits.push(`<strong>Episodes:</strong> ${episodes.length}`);
      extraInfoEl.innerHTML = bits.join(' &nbsp;•&nbsp; ');
    }

    tagsEl.innerHTML = (s.tags || [])
      .map((t) => `<a href="/videos?tag=${encodeURIComponent(t.slug)}" class="badge badge-ott">#${escapeHtml(t.name)}</a>`)
      .join(' ');

    const relatedList = res.related || [];
    relatedEl.innerHTML = relatedList.length
      ? relatedList.map((rs, idx) => renderSeriesCard(rs, idx)).join('')
      : '<p style="color:var(--text-secondary);">No related web series yet.</p>';

    let liked = false;
    document.getElementById('like-btn')?.addEventListener('click', async () => {
      if (liked) return;
      liked = true;
      try {
        const lk = await apiFetch(`/api/series/${s.id}/like`, { method: 'POST' });
        document.getElementById('like-count').textContent = lk.likes_count;
        showToast('Liked!', 'success');
      } catch (err) {
        liked = false;
        showToast(err.message, 'error');
      }
    });

    const reportModal = document.getElementById('report-modal');
    document.getElementById('open-report-btn')?.addEventListener('click', () => reportModal?.classList.remove('hidden'));
    document.getElementById('close-report-btn')?.addEventListener('click', () => reportModal?.classList.add('hidden'));
    document.getElementById('series-report-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const report_type = document.getElementById('rep-type').value;
        const reporter_email = document.getElementById('rep-email').value.trim();
        const details = document.getElementById('rep-details').value.trim();
        await apiFetch('/api/reports', {
          method: 'POST',
          body: JSON.stringify({
            report_type,
            reporter_email,
            series_id: s.id,
            subject: `Series Report: ${s.title}`,
            details,
          }),
        });
        showToast('Report submitted. Thank you!', 'success');
        reportModal?.classList.add('hidden');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  } catch (err) {
    playerBox.innerHTML = `<div class="empty-state">${escapeHtml(err.message)}</div>`;
  }
}
