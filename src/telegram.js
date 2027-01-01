import { isValidHttpUrl, isValidUuid, jsonResponse, readJson, sanitizeText, slugify } from './utils.js';
import { purgePublicFeedCache, runSitemapSync } from './sitemap.js';

function getAllowedIds(env) {
  const raw = `${env.TELEGRAM_ADMIN_IDS || ''},${env.OWNER_IDS || ''},${env.ADMIN_IDS || ''}`;
  return new Set(
    raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
  );
}

async function tgCall(env, method, payload) {
  const token = env.TELEGRAM_BOT_TOKEN;
  if (!token) return null;
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return await res.json().catch(() => null);
  } catch {
    return null;
  }
}

export async function notifyTelegramAdmins(env, text) {
  const ids = Array.from(getAllowedIds(env));
  if (!ids.length || !env.TELEGRAM_BOT_TOKEN) return;
  await Promise.all(
    ids.map((chatId) =>
      tgCall(env, 'sendMessage', {
        chat_id: chatId,
        text,
        parse_mode: 'Markdown',
        disable_web_page_preview: true,
      })
    )
  );
}

function mainKeyboard() {
  return {
    inline_keyboard: [
      [
        { text: '➕ Add Web Series', callback_data: 'cmd:add' },
        { text: '🔄 Sync Sitemap', callback_data: 'cmd:sync' },
      ],
      [
        { text: '📊 Live Stats', callback_data: 'cmd:stats' },
        { text: '💰 Ads On/Off', callback_data: 'cmd:ads' },
      ],
      [
        { text: '🚩 Open Reports', callback_data: 'cmd:reports' },
        { text: '📢 Announcement', callback_data: 'cmd:announce' },
      ],
    ],
  };
}

async function sendMsg(env, chatId, text, replyMarkup = null) {
  const payload = {
    chat_id: chatId,
    text,
    parse_mode: 'Markdown',
    disable_web_page_preview: true,
  };
  if (replyMarkup) payload.reply_markup = replyMarkup;
  return tgCall(env, 'sendMessage', payload);
}

async function getStatsText(db) {
  const [
    { count: totalSeries },
    { count: openReports },
    { data: viewsRows },
    { data: settingsRows },
  ] = await Promise.all([
    db.select('series', { select: 'id', filters: { is_published: 'eq.true' }, limit: 1, countExact: true }),
    db.select('reports', { select: 'id', filters: { status: 'eq.open' }, limit: 1, countExact: true }),
    db.select('series', { select: 'views_count', limit: 1000 }),
    db.select('site_settings', { select: 'key,value' }),
  ]);

  const totalViews = (viewsRows || []).reduce((s, r) => s + Number(r.views_count || 0), 0);
  const settings = {};
  for (const r of settingsRows || []) settings[r.key] = r.value;

  const adsStatus = settings.ads_config?.enabled ? '🟢 ON' : '🔴 OFF';
  const smStatus = settings.sitemap_config?.enabled ? '🟢 Auto ON' : '🟡 Manual';
  const lastSync = settings.sitemap_config?.last_result || 'Never';

  return (
    `🎬 *UncutMoza Control Center*\n\n` +
    `📺 *Published Series:* ${totalSeries || 0}\n` +
    `👁 *Total Views:* ${totalViews.toLocaleString()}\n` +
    `🚩 *Open Reports:* ${openReports || 0}\n` +
    `💰 *Ads Status:* ${adsStatus}\n` +
    `🔄 *Sitemap:* ${smStatus}\n` +
    `📝 *Last Sync:* ${lastSync}`
  );
}

async function getSession(db, chatId) {
  const { data } = await db.selectOne('telegram_sessions', {
    filters: { chat_id: `eq.${String(chatId)}` },
  });
  return data?.state || null;
}

async function setSession(db, chatId, state) {
  await db.upsert('telegram_sessions', { chat_id: String(chatId), state }, 'chat_id');
}

async function clearSession(db, chatId) {
  await db.remove('telegram_sessions', { chat_id: `eq.${String(chatId)}` }).catch(() => {});
}

function parseEpisodeLines(rawText) {
  const lines = String(rawText || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const episodes = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (line.includes('|')) {
      const [lbl, stream, dl] = line.split('|').map((p) => p.trim());
      if (isValidHttpUrl(stream)) {
        episodes.push({
          label: sanitizeText(lbl || `Episode ${episodes.length + 1}`, 50),
          streaming_url: stream,
          download_url: isValidHttpUrl(dl) ? dl : '',
        });
      }
    } else if (isValidHttpUrl(line)) {
      episodes.push({
        label: `Episode ${episodes.length + 1}`,
        streaming_url: line,
        download_url: /\.(?:mp4|webm|mov)(?:[?#]|$)/i.test(line) ? line : '',
      });
    }
  }
  return episodes;
}

async function handleWizardStep(env, db, chatId, text, origin) {
  const sess = await getSession(db, chatId);
  if (!sess) return false;

  if (text.toLowerCase() === '/cancel' || text.toLowerCase() === 'cancel') {
    await clearSession(db, chatId);
    await sendMsg(env, chatId, '❌ Cancelled.', mainKeyboard());
    return true;
  }

  if (sess.mode === 'announce') {
    const msg = sanitizeText(text, 300);
    if (!msg) {
      await sendMsg(env, chatId, '⚠️ Please send a valid announcement message (or `/cancel`).');
      return true;
    }
    await db.insert('announcements', { title: 'Notice', message: msg, is_active: true });
    await clearSession(db, chatId);
    await purgePublicFeedCache(origin);
    await sendMsg(env, chatId, `✅ *Announcement Live:*\n${msg}`, mainKeyboard());
    return true;
  }

  if (sess.mode === 'add_series') {
    if (sess.step === 'title') {
      const title = sanitizeText(text, 180);
      if (!title) {
        await sendMsg(env, chatId, '⚠️ Enter a valid Web Series title:');
        return true;
      }
      await setSession(db, chatId, { ...sess, title, step: 'ott' });
      await sendMsg(
        env,
        chatId,
        `✅ Title: *${title}*\n\n2️⃣ Send *OTT Network / Category* (e.g. \`Ullu\`, \`PrimeShots\`, \`Hindi Web Series\`) or send \`skip\`:`
      );
      return true;
    }

    if (sess.step === 'ott') {
      const ott = text.toLowerCase() === 'skip' ? 'Hindi Web Series' : sanitizeText(text, 60);
      await setSession(db, chatId, { ...sess, ott, step: 'thumb' });
      await sendMsg(
        env,
        chatId,
        `✅ OTT/Category: *${ott}*\n\n3️⃣ Send *Thumbnail Image URL* (https://...) or send \`skip\`:`
      );
      return true;
    }

    if (sess.step === 'thumb') {
      const thumb = text.toLowerCase() === 'skip' ? '/assets/images/og-cover.svg' : text.trim();
      if (thumb !== '/assets/images/og-cover.svg' && !isValidHttpUrl(thumb)) {
        await sendMsg(env, chatId, '⚠️ Invalid URL. Send a valid `https://` image URL or `skip`:');
        return true;
      }
      await setSession(db, chatId, { ...sess, thumb, step: 'episodes' });
      await sendMsg(
        env,
        chatId,
        `4️⃣ Send *Episode URLs* (one per line, OR \`Episode 1 | StreamURL | DownloadURL\`):\n\nExample:\n\`Episode 1 | https://cdn.../ep1.mp4\`\n\`Episode 2 | https://cdn.../ep2.mp4\``
      );
      return true;
    }

    if (sess.step === 'episodes') {
      const episodes = parseEpisodeLines(text);
      if (!episodes.length) {
        await sendMsg(env, chatId, '⚠️ No valid HTTP/HTTPS stream URLs found. Paste at least 1 URL (or `/cancel`):');
        return true;
      }

      const { data: catRow } = await db.upsert(
        'categories',
        { name: sess.ott, slug: slugify(sess.ott, false), is_active: true },
        'slug'
      );
      const catId = catRow?.[0]?.id || null;
      const slug = slugify(sess.title, true);

      const { data: created, error } = await db.insert('series', {
        title: sess.title,
        slug,
        description: `Watch and download ${sess.title} (${sess.ott}) all ${episodes.length} episodes free in HD on UncutMoza.`,
        category_id: catId,
        ott_network: sess.ott,
        language: 'Hindi',
        quality: 'HD',
        thumbnail_url: sess.thumb,
        streaming_url: episodes[0].streaming_url,
        download_url: episodes[0].download_url || '',
        episodes,
        is_published: true,
      });

      await clearSession(db, chatId);
      if (error || !created?.[0]) {
        await sendMsg(env, chatId, `❌ Failed to save series: ${error?.message || 'Unknown error'}`, mainKeyboard());
        return true;
      }

      await purgePublicFeedCache(origin);
      const watchUrl = `${origin}/watch?v=${encodeURIComponent(created[0].slug)}`;
      await sendMsg(
        env,
        chatId,
        `🎉 *Published Web Series!*\n\n*Title:* ${sess.title}\n*Episodes:* ${episodes.length}\n*Link:* ${watchUrl}`,
        mainKeyboard()
      );
      return true;
    }
  }

  return false;
}

async function handleCommand(env, db, chatId, cmd, origin) {
  if (cmd === 'cmd:start' || cmd === '/start' || cmd === '/menu') {
    await clearSession(db, chatId);
    const stats = await getStatsText(db);
    await sendMsg(env, chatId, stats, mainKeyboard());
    return;
  }

  if (cmd === 'cmd:stats' || cmd === '/stats') {
    const stats = await getStatsText(db);
    await sendMsg(env, chatId, stats, mainKeyboard());
    return;
  }

  if (cmd === 'cmd:add' || cmd === '/add') {
    await setSession(db, chatId, { mode: 'add_series', step: 'title' });
    await sendMsg(env, chatId, '🎬 *Add New Web Series*\n\n1️⃣ Send the *Web Series Title* (or `/cancel`):');
    return;
  }

  if (cmd === 'cmd:announce' || cmd === '/announce') {
    await setSession(db, chatId, { mode: 'announce', step: 'text' });
    await sendMsg(env, chatId, '📢 Send the *Announcement text* to display at the top of UncutMoza (or `/cancel`):');
    return;
  }

  if (cmd === 'cmd:sync' || cmd === '/sync') {
    await sendMsg(env, chatId, '🔄 Syncing configured sitemaps...');
    const res = await runSitemapSync(db, { force: true, origin });
    await sendMsg(
      env,
      chatId,
      res.ok ? `✅ *Sitemap Sync Complete*\n${res.summary}` : `❌ *Sync Error:* ${res.error}`,
      mainKeyboard()
    );
    return;
  }

  if (cmd === 'cmd:ads' || cmd === '/ads') {
    const { data: row } = await db.selectOne('site_settings', { filters: { key: 'eq.ads_config' } });
    const cur = row?.value || {};
    const nextVal = { ...cur, enabled: !(cur.enabled === true) };
    await db.upsert('site_settings', { key: 'ads_config', value: nextVal, is_public: true }, 'key');
    await purgePublicFeedCache(origin);
    await sendMsg(
      env,
      chatId,
      `💰 *Ads are now ${nextVal.enabled ? '🟢 ENABLED' : '🔴 DISABLED'}*`,
      mainKeyboard()
    );
    return;
  }

  if (cmd === 'cmd:reports' || cmd === '/reports') {
    const { data: reports } = await db.select('reports', {
      select: 'id,series_id,report_type,subject,details,created_at',
      filters: { status: 'eq.open' },
      order: 'created_at.desc',
      limit: 5,
    });
    if (!reports || !reports.length) {
      await sendMsg(env, chatId, '✅ No open DMCA or broken-link reports!', mainKeyboard());
      return;
    }
    for (const r of reports) {
      const kb = {
        inline_keyboard: [
          [
            { text: '✅ Mark Resolved', callback_data: `rep:res:${r.id}` },
            ...(r.series_id ? [{ text: '🗑 Delete Series', callback_data: `rep:del:${r.id}:${r.series_id}` }] : []),
          ],
        ],
      };
      await sendMsg(
        env,
        chatId,
        `🚩 *${r.report_type.toUpperCase()}*\n*Subject:* ${r.subject}\n*Details:* ${String(r.details || '').slice(0, 220)}`,
        kb
      );
    }
    return;
  }

  if (cmd.startsWith('rep:res:')) {
    const repId = cmd.slice(8);
    if (isValidUuid(repId)) {
      await db.update('reports', { id: `eq.${repId}` }, { status: 'resolved' });
      await sendMsg(env, chatId, '✅ Report marked as resolved.', mainKeyboard());
    }
    return;
  }

  if (cmd.startsWith('rep:del:')) {
    const parts = cmd.split(':');
    const repId = parts[2];
    const seriesId = parts[3];
    if (isValidUuid(seriesId)) {
      await db.remove('series', { id: `eq.${seriesId}` });
      await purgePublicFeedCache(origin);
    }
    if (isValidUuid(repId)) {
      await db.update('reports', { id: `eq.${repId}` }, { status: 'resolved', admin_note: 'Series removed via Telegram' });
    }
    await sendMsg(env, chatId, '🗑 Reported web series deleted & ticket resolved.', mainKeyboard());
  }
}

export function registerTelegramRoutes(router) {
  router.post('/telegram/webhook', async (request, ctx) => {
    const secret = ctx.env.TELEGRAM_WEBHOOK_SECRET || '';
    if (secret) {
      const headerToken = request.headers.get('X-Telegram-Bot-Api-Secret-Token') || '';
      if (headerToken !== secret) {
        return jsonResponse({ ok: false, error: 'Unauthorized webhook' }, 403);
      }
    }

    const update = await readJson(request);
    if (!update) return jsonResponse({ ok: true });

    const allowed = getAllowedIds(ctx.env);
    const origin = (ctx.env.SITE_URL || new URL(request.url).origin).replace(/\/+$/, '');

    const cb = update.callback_query;
    if (cb) {
      const chatId = String(cb.message?.chat?.id || cb.from?.id || '');
      if (!allowed.has(chatId)) return jsonResponse({ ok: true });

      ctx.waitUntil(
        (async () => {
          await tgCall(ctx.env, 'answerCallbackQuery', { callback_query_id: cb.id });
          await handleCommand(ctx.env, ctx.db, chatId, cb.data || '', origin);
        })()
      );
      return jsonResponse({ ok: true });
    }

    const msg = update.message;
    if (msg && msg.text) {
      const chatId = String(msg.chat?.id || msg.from?.id || '');
      if (!allowed.has(chatId)) return jsonResponse({ ok: true });

      const text = msg.text.trim();
      ctx.waitUntil(
        (async () => {
          if (text.startsWith('/') && text !== '/cancel') {
            await handleCommand(ctx.env, ctx.db, chatId, text.split(' ')[0].toLowerCase(), origin);
            return;
          }
          const handled = await handleWizardStep(ctx.env, ctx.db, chatId, text, origin);
          if (!handled) {
            await handleCommand(ctx.env, ctx.db, chatId, '/menu', origin);
          }
        })()
      );
    }

    return jsonResponse({ ok: true });
  });
}
