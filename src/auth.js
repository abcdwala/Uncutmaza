import { errorResponse, jsonResponse, readJson, sanitizeText } from './utils.js';
import { requireAuth } from './security.js';

async function syncOwnerRoleIfMatched(db, env, user, profile) {
  const ownerEmail = String(env.OWNER_EMAIL || '').trim().toLowerCase();
  if (ownerEmail && user?.email && user.email.toLowerCase() === ownerEmail && profile && profile.role !== 'owner') {
    const { data } = await db.update('profiles', { id: `eq.${user.id}` }, { role: 'owner' });
    if (data?.[0]) return data[0];
  }
  return profile;
}

function buildPermissions(profile) {
  const role = profile?.role || 'user';
  return {
    role,
    is_staff: ['moderator', 'admin', 'owner'].includes(role),
    is_admin: ['admin', 'owner'].includes(role),
    is_owner: role === 'owner',
  };
}

export function registerAuthRoutes(router) {
  // POST /api/auth/login
  router.post('/api/auth/login', async (request, ctx) => {
    const body = await readJson(request);
    if (!body) return errorResponse('Invalid JSON payload.');

    const email = sanitizeText(body.email, 150).toLowerCase();
    const password = String(body.password || '');
    if (!email || !password) return errorResponse('Email and password are required.');

    const res = await fetch(`${ctx.db.url}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: {
        apikey: ctx.db.anonKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ email, password }),
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.access_token) {
      return errorResponse(data.error_description || data.msg || 'Invalid email or password.', 401, 'AUTH_FAILED');
    }

    let { data: profile } = await ctx.db.selectOne('profiles', {
      filters: { id: `eq.${data.user.id}` },
    });
    profile = await syncOwnerRoleIfMatched(ctx.db, ctx.env, data.user, profile);

    if (profile?.is_banned) {
      return errorResponse('Your account is suspended.', 403, 'ACCOUNT_BANNED');
    }

    return jsonResponse({
      ok: true,
      session: {
        access_token: data.access_token,
        refresh_token: data.refresh_token,
        expires_in: data.expires_in,
      },
      user: data.user,
      profile,
      permissions: buildPermissions(profile),
    });
  });

  // POST /api/auth/register
  router.post('/api/auth/register', async (request, ctx) => {
    const body = await readJson(request);
    if (!body) return errorResponse('Invalid JSON payload.');

    const email = sanitizeText(body.email, 150).toLowerCase();
    const password = String(body.password || '');
    const username = sanitizeText(body.username, 40).toLowerCase().replace(/[^a-z0-9_]/g, '');
    const displayName = sanitizeText(body.display_name || username, 60);
    const birthYear = Number.parseInt(body.birth_year, 10);
    const ageConfirmed = body.age_confirmed === true;

    if (!email || password.length < 8) return errorResponse('Valid email and password (min 8 chars) required.');
    if (!username || username.length < 3) return errorResponse('Username must be at least 3 characters.');
    const curYear = new Date().getFullYear();
    if (!ageConfirmed || !Number.isFinite(birthYear) || curYear - birthYear < 18) {
      return errorResponse('You must be at least 18 years old to register.', 403, 'AGE_RESTRICTED');
    }

    const res = await fetch(`${ctx.db.url}/auth/v1/signup`, {
      method: 'POST',
      headers: {
        apikey: ctx.db.anonKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        email,
        password,
        data: {
          username,
          display_name: displayName,
          birth_year: String(birthYear),
          age_confirmed: 'true',
        },
      }),
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return errorResponse(data.msg || data.error_description || 'Registration failed.', 400);
    }

    return jsonResponse({
      ok: true,
      user: data.user || data,
      session: data.access_token ? data : null,
      message: data.access_token ? 'Account created!' : 'Account created! Please verify your email or login.',
    });
  });

  // POST /api/auth/refresh
  router.post('/api/auth/refresh', async (request, ctx) => {
    const body = await readJson(request);
    const refreshToken = String(body?.refresh_token || '');
    if (!refreshToken) return errorResponse('Refresh token required.', 400);

    const res = await fetch(`${ctx.db.url}/auth/v1/token?grant_type=refresh_token`, {
      method: 'POST',
      headers: {
        apikey: ctx.db.anonKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ refresh_token: refreshToken }),
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.access_token) {
      return errorResponse('Session expired. Please login again.', 401);
    }

    return jsonResponse({
      ok: true,
      session: {
        access_token: data.access_token,
        refresh_token: data.refresh_token,
        expires_in: data.expires_in,
      },
    });
  });

  // GET /api/auth/me
  router.get('/api/auth/me', async (_request, ctx) => {
    const err = requireAuth(ctx);
    if (err) return err;

    const profile = await syncOwnerRoleIfMatched(ctx.db, ctx.env, ctx.auth.user, ctx.auth.profile);
    return jsonResponse({
      ok: true,
      user: ctx.auth.user,
      profile,
      permissions: buildPermissions(profile),
    });
  });
}
