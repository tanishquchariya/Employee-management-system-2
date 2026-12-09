# Firebase Hosting configuration

## Build with the API's address

Firebase Hosting cannot proxy to the API on EC2, so the frontend calls the API
by its own https address, set **at build time**:

```bash
# .env.production (a public URL, no secrets) or the CI build environment
VITE_API_BASE_URL=https://api.example.com/api/v1
```

```bash
npm ci && npm run build && firebase deploy --only hosting
```

A production build refuses to run without an absolute `https://` value. Before
that guard, a build without it fell back to the relative `/api/v1`, which
Hosting's SPA rewrite answers with `index.html` — sign-in then "returns" the app
page instead of reaching the API. If a deployed bundle ever does get a web page
where the API should answer, it now shows "The app is not connected to its
server" instead of failing silently.

The API side of the same setup (see the backend `.env.example`):

| API variable | Value |
|---|---|
| `CORS_ORIGINS` | `https://<site>.web.app` (exact origin; add the custom domain if you use one) |
| `COOKIE_CROSS_SITE` | `true` — the refresh cookie must be `SameSite=None; Secure` across sites |
| `API_PUBLIC_URL` | the API's https URL (required with `COOKIE_CROSS_SITE`) |
| `APP_BASE_URL` | `https://<site>.web.app` (password-reset links) |
| `TRUST_PROXY_HOPS` | proxies in front of the API (1 for one ALB or nginx) |

The API must be served over https (a certificate on an ALB or nginx in front of
the instance): the site is https, so the browser blocks plain-http calls.

## Why `index.html` is `no-cache` and `/assets/**` is `immutable`

Vite emits `index.html` as the only unhashed file; everything under `/assets/`
carries a content hash in its name. Those are the two halves of one decision:

- **`index.html` must never be cached.** It is the document that names which
  hashed bundle to load. A cached copy pins a browser to an old bundle
  indefinitely, and Firebase Hosting's default is to cache aggressively.
- **Hashed assets can be cached forever.** A changed file gets a new name, so
  `immutable` is safe and is what makes the no-cache HTML cheap: one small
  uncached request per visit, everything else from cache.

The `/` entry duplicates the `/index.html` one because Firebase serves the root
path without rewriting the URL, and a header rule keyed on `/index.html` alone
does not match it.

**This is not a performance setting. It is a correctness one, and FE-2 depends
on it.** Step 5 of the refresh-token sequence waits for two counters to reach
zero — clients still sending the refresh token in the request body, and clients
not yet sending the CSRF header. Both counters measure *requests*. A browser
holding a cached `index.html` is running the old bundle and **is not making
those requests while it sits idle**, so the counters read zero while those
clients still exist. The soak would end, step 6 would remove the body path, and
that batch of clients would be signed out on their next visit — after the window
chosen to avoid exactly that.

A long HTML cache therefore makes the soak longer than it appears with nothing
showing it. Deploy this before step 5 begins.

## Deploy order: frontend first, then the API

The API enforces the CSRF check on `/auth/refresh` by default in production
(`CSRF_ENFORCE` unset). This frontend sends `X-CSRF-Token` from the token the
login/refresh response returns, so it works against an enforcing and a
non-enforcing API alike. Release in this order:

1. `firebase deploy --only hosting` — the new bundle; `index.html` is
   `no-cache`, so open tabs pick it up on their next load.
2. Then deploy the API (and start the report worker, `npm run worker`).

Deploying the API first signs out any tab still running a bundle that does not
send the header, on its next token refresh.

## What is deliberately NOT here

**No `*.web.app` pattern anywhere, anchored or otherwise.** Firebase preview
channels get their own hostname per channel, and granting them access to the
production API means either enumerating hostnames as they are created or
matching a pattern. `*.web.app` grants every Firebase site on the internet; an
anchored pattern narrows that, and the anchoring is the part somebody loosens
later when a preview does not work. Previews point at a separate API
environment. The production `CORS_ORIGINS` names production only.

**No API rewrite.** Firebase Hosting rewrites only reach Cloud Functions, Cloud
Run and Dynamic Links — it cannot proxy to an EC2 host. The frontend calls the
API's own origin directly, which is why the deployment is cross-origin and why
the refresh cookie needs `SameSite=None; Secure`. See `claude/fe2-sequence`.

## Security headers

Every path (`**`) carries a Content-Security-Policy, HSTS, `nosniff`,
`Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: DENY`
and a restrictive `Permissions-Policy`. The CSP allows scripts from this
origin only (the build emits no inline scripts), inline styles (React style
props and the print windows use them), images from `https:`/`data:`/`blob:`
(presigned photo URLs, generated avatars), and `connect-src 'self' https:` so
the SPA can reach the cross-origin API. If the API host is fixed, narrow
`connect-src` to it. A new external origin must be added to the policy or the
browser will block it.
