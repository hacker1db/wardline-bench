# Environments: production, persistent dev, PR previews

| Environment | URL | Vercel env | WorkOS | Data |
| --- | --- | --- | --- | --- |
| Production | `https://wardline-bench.vercel.app` | `production` | production environment (`sk_live_…`) | real results index |
| Persistent dev | stable branch URL for `dev`: `https://wardline-bench-git-dev-zerobitdev.vercel.app` | `preview` (branch `dev`) | **staging** environment (`sk_test_…`) | seeded demo runs only (`node bench/seed-demo.mjs`) |
| PR preview | per-PR URL Vercel posts on the PR | `preview` | **staging** environment | seeded demo runs only |
| Local | `http://localhost:5173` | unset → `development` | staging | seeded demo runs |

## Guarantees in code

- `ui/src/lib/server/env.ts` fails closed: preview or development with a production WorkOS key, production with a staging key, partial config, or a short seal key all refuse to start a login.
- `GET /healthz` is public and returns only `{ ok, env, auth, commit }` (200 when auth is configured, 503 otherwise). No emails, keys or results.
- `scripts/smoke.mjs <url>` is a read-only, unauthenticated smoke test: health, unauthenticated redirect, WorkOS authorize URL with this deployment's `redirect_uri`, and forged-state rejection on the callback. Exit 0 pass, 1 fail, 2 blocked by Vercel Deployment Protection.
- CI job `preview-smoke` runs it on every successful non-production `deployment_status`.

## Setup still needed (operator, all CLI or API; no portal steps)

These change settings or need credentials, so they are not done by the agent.

1. **WorkOS staging environment.** Use the existing WorkOS staging environment for this app (no new paid resources). In it, allow redirect URIs `https://wardline-bench-*-zerobitdev.vercel.app/auth/callback` (WorkOS allows wildcards in staging only) and `http://localhost:5173/auth/callback`. Create one test user with a verified email for smoke login.
2. **Preview and development env vars** (staging values only; never copy production ones):

   ```sh
   cd ui
   for k in WORKOS_API_KEY WORKOS_CLIENT_ID WORKOS_COOKIE_PASSWORD ALLOWED_EMAILS; do
     vercel env add "$k" preview
     vercel env add "$k" development
   done
   ```

   `WORKOS_COOKIE_PASSWORD` must be a new random 32+ char value: `openssl rand -base64 32`. `ALLOWED_EMAILS` is the staging test user only.
3. **Git link for PR previews and the dev branch URL.** The project is deployed by CLI and has no Git link, so no PR preview exists today. Linking makes every push to `main` deploy to production automatically, so confirm that first:

   ```sh
   cd ui && vercel git connect https://github.com/hacker1db/wardline-bench
   vercel api /v9/projects/wardline-bench -X PATCH --input <(printf '{"rootDirectory":"ui"}')
   git push origin main:dev   # creates the persistent dev branch
   ```

4. **Deployment Protection.** Vercel Authentication currently covers every `*.vercel.app` URL except production's alias (`all_except_custom_domains`), so previews return a Vercel login before the app. Options, cheapest first:
   - keep it and run smoke only from a Vercel-signed-in operator; or
   - turn protection off for previews (WorkOS + allowlist still gate the app): `vercel api /v9/projects/wardline-bench -X PATCH --input <(printf '{"ssoProtection":null}')`.
   Do not use a protection-bypass token in CI without explicit approval.

## Verify

```sh
node --test "bench/**/*.test.mjs" "ui/src/**/*.test.ts"
node scripts/smoke.mjs https://wardline-bench.vercel.app
node scripts/smoke.mjs https://wardline-bench-git-dev-zerobitdev.vercel.app
```
