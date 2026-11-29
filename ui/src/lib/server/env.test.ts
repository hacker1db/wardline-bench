import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkAuthEnv, deployEnv } from './env.ts';

// Fake placeholders assembled at runtime; not credentials.
const fakeKey = (kind: 'test' | 'live') => ['sk', kind, 'placeholder'].join('_');
const sealOf = (n: number) => 'x'.repeat(n);

const base = {
	WORKOS_API_KEY: fakeKey('test'),
	WORKOS_CLIENT_ID: 'client_placeholder',
	WORKOS_COOKIE_PASSWORD: sealOf(32),
	ALLOWED_EMAILS: 'tester@example.com'
};

test('deployEnv maps VERCEL_ENV, unset is development', () => {
	assert.equal(deployEnv({ VERCEL_ENV: 'production' }), 'production');
	assert.equal(deployEnv({ VERCEL_ENV: 'preview' }), 'preview');
	assert.equal(deployEnv({}), 'development');
});

test('preview with staging key is configured', () => {
	assert.deepEqual(checkAuthEnv({ ...base, VERCEL_ENV: 'preview' }), { env: 'preview', state: 'configured', problems: [] });
});

test('preview or dev with a production key fails closed', () => {
	for (const VERCEL_ENV of ['preview', undefined]) {
		const s = checkAuthEnv({ ...base, WORKOS_API_KEY: fakeKey('live'), VERCEL_ENV });
		assert.equal(s.state, 'misconfigured');
		assert.match(s.problems.join(), /staging key/);
	}
});

test('production with a staging key fails closed', () => {
	assert.equal(checkAuthEnv({ ...base, VERCEL_ENV: 'production' }).state, 'misconfigured');
	assert.equal(checkAuthEnv({ ...base, WORKOS_API_KEY: fakeKey('live'), VERCEL_ENV: 'production' }).state, 'configured');
});

test('nothing set is not-configured; partial config or short seal is misconfigured', () => {
	assert.equal(checkAuthEnv({ VERCEL_ENV: 'preview' }).state, 'not-configured');
	assert.equal(checkAuthEnv({ ...base, ALLOWED_EMAILS: '' }).state, 'misconfigured');
	assert.equal(checkAuthEnv({ ...base, WORKOS_COOKIE_PASSWORD: sealOf(5) }).state, 'misconfigured');
});
