/**
 * Village Household Data Management — Cloudflare Worker Backend
 * ZERO hardcoded secrets. All secrets must be configured via Workers Secrets:
 *   SESSION_SECRET, ADMIN_PIN_HASH, DATA_ENCRYPTION_KEY
 * Bindings required:
 *   DB (D1 Database), FILES (R2 Bucket), ALLOWED_ORIGIN (var)
 */

const enc = new TextEncoder();

function securityHeaders(origin) {
  return {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': origin || '',
    'Access-Control-Allow-Credentials': 'true',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Cache-Control': 'no-store'
  };
}

function json(data, status, origin, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...securityHeaders(origin), ...extraHeaders }
  });
}

async function sha256Hex(input) {
  const buf = await crypto.subtle.digest('SHA-256', enc.encode(input));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function pbkdf2Verify(password, storedHash) {
  // Format: pbkdf2$<iterations>$<saltHex>$<hashHex>
  const parts = String(storedHash || '').split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2') return false;
  const iterations = parseInt(parts[1], 10);
  const saltBytes = new Uint8Array(parts[2].match(/.{1,2}/g).map((b) => parseInt(b, 16)));
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const derived = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: saltBytes, iterations, hash: 'SHA-256' }, key, 256);
  const derivedHex = [...new Uint8Array(derived)].map((b) => b.toString(16).padStart(2, '0')).join('');
  return derivedHex === parts[3];
}

function getCookie(req, name) {
  const cookie = req.headers.get('Cookie') || '';
  const match = cookie.match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
  return match ? decodeURIComponent(match[1]) : null;
}

async function getSession(req, env) {
  const rawToken = getCookie(req, 'vd_session');
  if (!rawToken) return null;
  const tokenHash = await sha256Hex(rawToken);
  const row = await env.DB.prepare(
    'SELECT role, operator_id, village_id, expires_at FROM sessions WHERE token_hash = ?'
  ).bind(tokenHash).first();
  if (!row || row.expires_at < Date.now()) return null;
  return row;
}

async function audit(env, session, action, store, targetId, req) {
  const ip = req.headers.get('CF-Connecting-IP') || '';
  await env.DB.prepare(
    'INSERT INTO audit_logs (actor_role, actor_id, action, target_store, target_id, ip_address) VALUES (?, ?, ?, ?, ?, ?)'
  ).bind(session?.role || 'anon', session?.operator_id || null, action, store || null, targetId || null, ip).run();
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const origin = env.ALLOWED_ORIGIN || '';

    if (req.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: securityHeaders(origin) });
    }

    if (!env.SESSION_SECRET || !env.ADMIN_PIN_HASH) {
      return json({ ok: false, error: 'Server secrets not configured.' }, 500, origin);
    }

    try {
      // POST /api/login — server-side Admin or Village Operator authentication
      if (url.pathname === '/api/login' && req.method === 'POST') {
        const body = await req.json();
        const { type, pin, operatorId, password } = body || {};
        let role = null;
        let opId = null;
        let villageId = null;

        if (type === 'admin') {
          const valid = await pbkdf2Verify(String(pin || ''), env.ADMIN_PIN_HASH);
          if (!valid) return json({ ok: false, error: 'Invalid credentials' }, 401, origin);
          role = 'admin';
        } else if (type === 'operator') {
          const op = await env.DB.prepare(
            'SELECT id, village_id, password_hash, can_edit_family, paused FROM operators WHERE lower(id) = lower(?)'
          ).bind(String(operatorId || '')).first();
          if (!op || op.paused) return json({ ok: false, error: 'Invalid or paused operator' }, 401, origin);
          const valid = await pbkdf2Verify(String(password || ''), op.password_hash);
          if (!valid) return json({ ok: false, error: 'Invalid credentials' }, 401, origin);
          role = 'operator';
          opId = op.id;
          villageId = op.village_id;
        } else {
          return json({ ok: false, error: 'Invalid login type' }, 400, origin);
        }

        const rawToken = crypto.randomUUID() + '.' + crypto.randomUUID();
        const tokenHash = await sha256Hex(rawToken);
        const expiresAt = Date.now() + 8 * 60 * 60 * 1000; // 8 hours
        await env.DB.prepare(
          'INSERT INTO sessions (token_hash, role, operator_id, village_id, expires_at) VALUES (?, ?, ?, ?, ?)'
        ).bind(tokenHash, role, opId, villageId, expiresAt).run();

        await audit(env, { role, operator_id: opId }, 'login', 'sessions', opId || 'admin', req);

        const cookie = `vd_session=${encodeURIComponent(rawToken)}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=28800`;
        return json({ ok: true, role, operatorId: opId, villageId }, 200, origin, { 'Set-Cookie': cookie });
      }

      // POST /api/logout
      if (url.pathname === '/api/logout' && req.method === 'POST') {
        const rawToken = getCookie(req, 'vd_session');
        if (rawToken) {
          await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256Hex(rawToken)).run();
        }
        return json({ ok: true }, 200, origin, {
          'Set-Cookie': 'vd_session=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0'
        });
      }

      // All remaining endpoints require a valid session
      const session = await getSession(req, env);
      if (!session) {
        return json({ ok: false, error: 'Unauthorized' }, 401, origin);
      }

      // GET /api/me
      if (url.pathname === '/api/me' && req.method === 'GET') {
        return json({ ok: true, role: session.role, operatorId: session.operator_id, villageId: session.village_id }, 200, origin);
      }

      // GET /api/sync — scoped by role (Operators only receive their assigned village)
      if (url.pathname === '/api/sync' && req.method === 'GET') {
        const villages = session.role === 'admin'
          ? (await env.DB.prepare('SELECT * FROM villages').all()).results
          : (await env.DB.prepare('SELECT * FROM villages WHERE id = ?').bind(session.village_id).all()).results;
        const members = session.role === 'admin'
          ? (await env.DB.prepare('SELECT * FROM members').all()).results
          : (await env.DB.prepare('SELECT * FROM members WHERE village_id = ?').bind(session.village_id).all()).results;
        const customColumns = (await env.DB.prepare('SELECT * FROM custom_columns').all()).results;
        return json({ ok: true, villages, members, customColumns }, 200, origin);
      }

      // GET /api/audit (Admin only)
      if (url.pathname === '/api/audit' && req.method === 'GET') {
        if (session.role !== 'admin') return json({ ok: false, error: 'Forbidden' }, 403, origin);
        const logs = (await env.DB.prepare('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 200').all()).results;
        return json({ ok: true, logs }, 200, origin);
      }

      return json({ ok: false, error: 'Not found' }, 404, origin);
    } catch (err) {
      return json({ ok: false, error: 'Internal server error' }, 500, origin);
    }
  }
};
