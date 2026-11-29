#!/usr/bin/env node
// Deterministic, unauthenticated smoke test for a deployed Wardline Bench URL.
//   node scripts/smoke.mjs https://<deployment>
// Exit 0 = pass, 1 = fail, 2 = blocked (Vercel Deployment Protection in front of the app).
// Read-only GETs; never follows redirects; never sends credentials or bypass tokens.
const base = (process.argv[2] ?? process.env.SMOKE_URL ?? '').replace(/\/$/, '');
if (!/^https:\/\//.test(base)) {
	console.error('usage: smoke.mjs https://<deployment-url>');
	process.exit(1);
}
const get = (p) => fetch(base + p, { redirect: 'manual', headers: { 'user-agent': 'wardline-smoke' } });
const results = [];
const check = (name, ok, detail) => results.push({ name, ok, detail });

const root = await get('/');
const loc = root.headers.get('location') ?? '';
if (loc.startsWith('https://vercel.com/sso-api')) {
	console.log(`BLOCKED: ${base} is behind Vercel Deployment Protection; the app is not reachable without Vercel login.`);
	process.exit(2);
}

const health = await get('/healthz');
const body = await health.json().catch(() => null);
check('healthz 200 JSON', health.status === 200 && body?.ok === true, `${health.status} ${JSON.stringify(body)}`);
check('healthz reports nonprod env for preview URLs', !!body && (body.env !== 'production' || !/-git-|-[a-z0-9]{9}-/.test(base)), body?.env);
check('healthz has no secrets', !!body && Object.keys(body).every((k) => ['ok', 'env', 'auth', 'commit'].includes(k)), Object.keys(body ?? {}).join(','));

check('unauthenticated / redirects to /auth/login', [302, 303].includes(root.status) && loc.endsWith('/auth/login'), `${root.status} ${loc}`);
const login = await get('/auth/login');
const authz = new URL(login.headers.get('location') ?? 'about:blank');
check('login goes to WorkOS', authz.origin === 'https://api.workos.com', authz.origin);
check('redirect_uri is this deployment', authz.searchParams.get('redirect_uri') === `${base}/auth/callback`, authz.searchParams.get('redirect_uri'));
check('state is set', (authz.searchParams.get('state') ?? '').length >= 24, 'state length');
const cb = await get('/auth/callback?code=x&state=y');
check('callback rejects forged state', cb.status === 400, String(cb.status));

for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}  (${r.detail})`);
process.exit(results.every((r) => r.ok) ? 0 : 1);
