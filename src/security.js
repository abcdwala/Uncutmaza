import { errorResponse } from './utils.js';

export function getCorsHeaders(request, env) {
  const origin = request.headers.get('Origin') || '*';
  const allowed = env.SITE_URL ? env.SITE_URL.replace(/\/+$/, '') : '';
  const allowOrigin = !allowed || origin === allowed ? origin : '*';
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age': '86400',
  };
}

export function withSecurityHeaders(response, corsHeaders = {}) {
  const headers = new Headers(response.headers);
  for (const [k, v] of Object.entries(corsHeaders)) {
    headers.set(k, v);
  }
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export async function authenticateRequest(request, db) {
  const authHeader = request.headers.get('Authorization') || '';
  if (!authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  if (!token) return null;

  try {
    const res = await fetch(`${db.url}/auth/v1/user`, {
      headers: {
        apikey: db.anonKey,
        Authorization: `Bearer ${token}`,
      },
    });
    if (!res.ok) return null;
    const user = await res.json();
    if (!user?.id) return null;

    const { data: profile } = await db.selectOne('profiles', {
      filters: { id: `eq.${user.id}` },
    });

    const role = profile?.role || 'user';
    const isStaff = ['moderator', 'admin', 'owner'].includes(role);
    return {
      user,
      profile,
      role,
      isStaff,
      isAdmin: ['admin', 'owner'].includes(role),
      isOwner: role === 'owner',
    };
  } catch {
    return null;
  }
}

export function requireAuth(ctx) {
  if (!ctx.auth?.user) {
    return errorResponse('Authentication required.', 401, 'UNAUTHORIZED');
  }
  if (ctx.auth.profile?.is_banned) {
    return errorResponse('Account suspended.', 403, 'ACCOUNT_BANNED');
  }
  return null;
}

export function requireStaff(ctx) {
  const authErr = requireAuth(ctx);
  if (authErr) return authErr;
  if (!ctx.auth.isStaff) {
    return errorResponse('Admin privileges required.', 403, 'FORBIDDEN');
  }
  return null;
}
