# Chicken API Backend — Deployment Runbook (Phase E)

**Status:** Deployment procedure documented; deployment is not yet performed.
**Repository:** `cxitzawwai10-dotcom/Chicken`
**Purpose:** Make the Chicken backend reachable by Android APK builds without changing the Native Direct default or removing the optional Server Gateway.

## 1. Architecture that must remain unchanged

- Android Native Direct remains the default AI transport.
- API Manager's Server Gateway toggle remains OFF by default.
- Gateway ON routes AI generation and key-vault operations through the authenticated Chicken backend.
- Gateway OFF routes AI generation directly from Android to the provider and uses the Android-local key vault.
- Authentication, account/project APIs, project persistence, backups, and other backend-owned services remain backend-dependent regardless of the AI transport toggle.
- Never put provider secrets or `BYOK_MASTER_KEY` in `VITE_*` variables or in the APK.

## 2. Backend runtime

The repository's Express server listens on `0.0.0.0:3000`. Build the web assets with `npm run build`, then run the server with `NODE_ENV=production npm start`. The production server serves `dist/` and the API routes from the same origin.

The repository CI currently uses Node.js 22. A deployment runtime should use Node.js 22 or a compatible supported version and expose port 3000 (or map the platform's assigned port to 3000; the current source has a fixed `PORT = 3000`).

No production deployment manifest/container recipe or deployed backend URL was found in the repository during this audit. Select and configure the hosting target before creating an APK intended for production.

## 3. Required backend configuration

Set these as server-side environment variables or platform secrets:

| Variable | Required | Purpose |
|---|---:|---|
| `NODE_ENV=production` | Yes | Serve built frontend assets |
| `BYOK_MASTER_KEY` | Gateway/key vault | AES-256-GCM key-vault encryption; use a strong secret (prefer 32 random bytes encoded as 64 hex characters or valid 32-byte base64) |
| `CORS_ALLOWED_ORIGINS` | If extra web origins are used | Comma-separated exact HTTPS origins; Capacitor origins and `APP_URL` are already handled by the CORS policy |
| Firebase Admin Application Default Credentials | Yes for authenticated API routes | Allow Firebase Admin to verify Firebase ID tokens |
| Firebase project ID | Yes | Must match the project's `firebase-applet-config.json` / Firebase client project |

Do not commit secrets, print them in CI logs, or embed them in frontend build variables. Keep `BYOK_MASTER_KEY` stable across restarts and deployments; rotating it without a planned key migration can make existing encrypted provider keys undecryptable.

The Firebase Admin middleware initializes from Application Default Credentials and the project ID in `firebase-applet-config.json`. Grant the backend runtime identity the minimum Firebase Auth verification permissions it needs. Confirm that the Firebase client app and Admin project refer to the same Firebase project.

## 4. Persistent storage is a release requirement

The current server stores projects and backup data as files under `.studio_data/` relative to the server working directory. This is not an external database. The deployment must therefore provide a durable persistent disk/volume mounted at that exact path, preserve it across restarts and redeployments, and back it up.

Do not deploy the current file-backed storage onto an ephemeral container filesystem and call it production-ready. A restart or reschedule on ephemeral storage can lose user projects, backups, and related server-side data. Before production use, test write → restart/redeploy → read, backup creation, and backup restore.

If the selected hosting platform cannot provide a persistent disk mounted at `.studio_data/`, a durable storage migration is required before production sign-off.

## 5. Configure the Android/web build origin

After the backend is deployed and its HTTPS URL is known, set the GitHub repository Actions variable:

- `VITE_API_BASE_URL` = the backend's HTTPS origin only (for example, `https://api.example.com`; do not include an API path).

The CI workflow accepts `VITE_API_BASE_URL`, then `APP_URL`, as the build origin. The preferred explicit setting is `VITE_API_BASE_URL`. Do not use a guessed URL or the Firebase project ID as a backend URL.

Re-run the main CI workflow. Inspect both the verify and Android build logs to confirm the origin is present without exposing any secrets. The APK build must use the same deployed backend origin that is configured for the app.

## 6. Post-deployment smoke tests

Run these checks against the deployed HTTPS origin before enabling Gateway:

1. HTTPS/TLS certificate is valid and the service is reachable.
2. An unauthenticated request to an authenticated API returns the expected 401 response; it must not expose project or key data.
3. A valid Firebase ID token can access authenticated endpoints; an invalid/expired token is rejected.
4. CORS allows the intended Capacitor Android origins and configured web app origin, and rejects arbitrary origins.
5. Project create → update → list → server restart → list still returns the saved project.
6. Create backup → restart → list backup → restore backup works.
7. With `BYOK_MASTER_KEY` configured, add/list/update/delete a test provider key in Gateway mode; verify the stored record exposes only masked metadata and that a restart can decrypt/use it.
8. Gateway generation streams correctly and supports timeout/cancel/error handling.
9. Gateway OFF continues to use Native Direct for AI generation while backend authentication/project APIs continue to work.
10. Review server logs for sanitized errors only; ensure raw provider keys, Firebase tokens, and encryption secrets never appear.

## 7. Android device and live-provider matrix

Install only an APK built after `VITE_API_BASE_URL` is configured.

| Test | Native Direct (Gateway OFF) | Server Gateway (Gateway ON) |
|---|---|---|
| Firebase sign-in / sign-out | Required | Required |
| Local/server key vault selection | Android-local vault | Backend encrypted vault |
| OpenAI generation + streaming | Required | Required |
| Gemini generation + streaming | Required | Required |
| Claude generation + streaming | Required | Required |
| Custom OpenAI-compatible provider | Required | Required |
| Model discovery / refresh | Required | Required |
| Timeout / cancel / retry | Required | Required |
| Key-pool failover | Required | Required |
| Account switch / key isolation | Required | Required |
| Project save / reload / backup | Backend service must remain available | Backend service must remain available |

Use user-owned test credentials. Record provider, model, transport, request ID, result, latency, usage, and sanitized error code. Never record raw API keys or authorization tokens. Mark unsupported provider/transport combinations explicitly rather than assuming they passed.

## 8. Final sign-off evidence

Phase E can be signed off only after all of the following are attached to the release record:

- Actual backend HTTPS origin and successful Android build logs showing it was embedded.
- Hosting configuration and proof of durable `.studio_data/` storage (or completed migration to durable storage).
- Firebase Admin authentication and CORS smoke-test results.
- Project persistence and backup/restore results across a backend restart.
- Physical Android device test results for both transport modes.
- Real provider live-test results and sanitized production logs.
- Confirmation that Native Direct remains the default and Gateway remains optional.

Until then, report the status as **CI green; production deployment and Phase E sign-off blocked**.
