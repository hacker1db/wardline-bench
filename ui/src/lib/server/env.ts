// Environment guard for WorkOS auth. Pure, so it is unit-tested without WorkOS or Vercel.
//
// Vercel sets VERCEL_ENV to production, preview or development. Locally it is unset and
// treated as development. Non-production deployments must use a WorkOS staging environment
// (API key sk_test_...) so a preview or dev URL can never mint sessions against production.

export type DeployEnv = 'production' | 'preview' | 'development';

export const deployEnv = (e: Record<string, string | undefined>): DeployEnv =>
	e.VERCEL_ENV === 'production' ? 'production' : e.VERCEL_ENV === 'preview' ? 'preview' : 'development';

export type AuthEnvStatus = { env: DeployEnv; state: 'configured' | 'not-configured' | 'misconfigured'; problems: string[] };

export function checkAuthEnv(e: Record<string, string | undefined>): AuthEnvStatus {
	const env = deployEnv(e);
	const problems: string[] = [];
	const missing = ['WORKOS_API_KEY', 'WORKOS_CLIENT_ID', 'WORKOS_COOKIE_PASSWORD', 'ALLOWED_EMAILS'].filter((k) => !e[k]?.trim());
	if (missing.length === 4) return { env, state: 'not-configured', problems: [`missing ${missing.join(', ')}`] };
	if (missing.length) problems.push(`missing ${missing.join(', ')}`);
	if ((e.WORKOS_COOKIE_PASSWORD ?? '').length > 0 && (e.WORKOS_COOKIE_PASSWORD ?? '').length < 32) problems.push('WORKOS_COOKIE_PASSWORD must be 32+ chars');
	const key = e.WORKOS_API_KEY ?? '';
	if (env !== 'production' && key.startsWith('sk_live_')) problems.push(`${env} must use a WorkOS staging key (sk_test_), not production`);
	if (env === 'production' && key.startsWith('sk_test_')) problems.push('production must not use a WorkOS staging key');
	return { env, state: problems.length ? 'misconfigured' : 'configured', problems };
}
