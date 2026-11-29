import { json } from '@sveltejs/kit';
import { checkAuthEnv } from '#lib/server/env.ts';
import type { RequestHandler } from './$types';

// Public liveness and config-shape check. Returns no secrets, emails, or results data.
export const GET: RequestHandler = () => {
	const auth = checkAuthEnv(process.env);
	const commit = (process.env.VERCEL_GIT_COMMIT_SHA ?? '').slice(0, 7) || null;
	return json(
		{ ok: auth.state === 'configured', env: auth.env, auth: auth.state, commit },
		{ status: auth.state === 'configured' ? 200 : 503, headers: { 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } }
	);
};
