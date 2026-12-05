# sota.io MCP Server: AI Agent Context

This file provides AI agents with context about the sota.io platform when using the MCP server.

## Platform Overview

sota.io is an EU-native DevOps PaaS. Deploy any web app and get a live URL at `{slug}.sota.io`.

## Every Project Includes

- **Managed PostgreSQL 17**: `DATABASE_URL` is auto-injected into your container. No setup needed.
- **PgBouncer connection pooling**: Pool size 20, max 100 client connections.
- **Daily database backups**: 7-day retention, automatic.
- **Automatic HTTPS**: Let's Encrypt wildcard certificate.
- **Zero-downtime deploys**: Blue-green strategy with instant rollback.
- **Container isolation**: gVisor sandboxing.
- **EU hosting**: Hetzner Cloud, Germany. GDPR-compliant.

## Supported Frameworks

| Framework | Detection | Notes |
|-----------|-----------|-------|
| Next.js | `next.config.js/ts` | Add `output: 'standalone'` for best results |
| Node.js | `package.json` with `start` script | Express, Fastify, Koa, Hapi, etc. |
| Python | `requirements.txt` or `pyproject.toml` | Flask, FastAPI, Django |
| Custom | `Dockerfile` in project root | Go, Rust, Java, Ruby, PHP, anything. Port auto-detected from EXPOSE directive. |

**Your app MUST listen on `process.env.PORT`.** For auto-detected frameworks (Next.js, Node.js, Python), PORT is 8080. For custom Dockerfiles, the port is auto-detected from the `EXPOSE` directive (e.g., `EXPOSE 3000` sets `PORT=3000`). If no EXPOSE is found, it defaults to 8080.

## Database: How It Works

1. Create a project.
2. Deploy your app → the first deploy creates the PostgreSQL 17 database and injects `DATABASE_URL` into the container.
3. Your app reads `DATABASE_URL` from the environment, that's it.

You do NOT need to:
- Set `DATABASE_URL` manually
- Provision a database
- Configure connection strings
- Set up SSL for the database (internal network, sslmode=disable is safe)

If your app needs tables, run migrations on startup: there is no shell access to containers. Chain the migration command before your server start:

- **Prisma**: Use `npx prisma db push && node server.js` as your start script. Note: use `db push` (not `migrate deploy`) because PgBouncer transaction mode blocks advisory locks. Add `?pgbouncer=true` to DATABASE_URL in your Prisma schema.
- **PgBouncer driver settings** (tested against the platform's PgBouncer): psycopg 3 `prepare_threshold=None`, asyncpg `statement_cache_size=0`, SQLAlchemy `connect_args` with the same, node-postgres without named queries, postgres.js `prepare: false`, pgx `default_query_exec_mode=exec` (never `describe_exec`). No `LISTEN/NOTIFY`, no session `SET` (use `SET LOCAL`), no session advisory locks (use `pg_advisory_xact_lock`).
- **Drizzle**: `npx drizzle-kit push && node server.js` applies schema changes without migration files, works with PgBouncer.
- **TypeORM**: `npx typeorm migration:run -d dist/data-source.js && node dist/server.js`
- **Sequelize**: `npx sequelize-cli db:migrate && node server.js`
- **Knex**: `npx knex migrate:latest && node server.js`
- **Django**: `python manage.py migrate --noinput && gunicorn myproject.wsgi --bind 0.0.0.0:$PORT`
- **Alembic**: `alembic upgrade head && uvicorn app.main:app --host 0.0.0.0 --port $PORT`

Full migration guide: https://sota.io/docs/guides/postgresql

## Environment Variables

- `PORT`: Auto-injected. 8080 for auto-detected frameworks, or from Dockerfile EXPOSE for custom builds. Do not override.
- `DATABASE_URL`: PostgreSQL connection string (auto-injected).
- Custom vars set via `set-env` tool are encrypted at rest (AES-256-GCM).
- Changing env vars does NOT restart the app. Call `redeploy` (same image, new env, no build) to apply.
- Enterprise model connections (rolling out): provider keys from the account arrive as `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `MISTRAL_API_KEY`, `OPENAI_COMPATIBLE_*` and the `*_MODEL` variables; see "Language models on Enterprise apps" below.
- `get-env` masks values; reveal one value (`key` + `reveal: true`) only when the user asks for it, a managed database value only with `include_managed: true` when the user explicitly asks. Masking keeps secrets out of the conversation; it is not access control.
- `set-env` values are runtime only. Next.js `NEXT_PUBLIC_*` (build-time) values belong in a committed file such as `.env.production`.
- Secrets never go into an uploaded file. A folder deploy uses `.sotaignore` (or the `.gitignore`, which never drops `.env.production` or `.env.example`); `.env`, `.env.local`, `.env.*.local` and `.envrc` are always left out.
- Enterprise: the platform does not support calls between apps (names of other apps do not resolve). A direct call by address is unsupported, skips the sign-in and can carry any identity header: never treat it as a signed-in user. Shared code is built into each app; apps that need each other's data belong in one app.

## Custom Domains

Every project can have up to 5 custom domains with automatic HTTPS via Let's Encrypt.

- **Apex domains** (example.com): Add an A record pointing to `23.88.45.28` (edge proxy).
- **Subdomains** (app.example.com): Add a CNAME record pointing to `{slug}.sota.io`.
- SSL certificates are provisioned automatically via HTTP-01 challenge after DNS verification.
- Domain statuses: `pending` (waiting for DNS) → `verified` (SSL provisioning) → `active` (live with HTTPS).

Manage via API:
- `POST /v1/projects/:id/domains`: Add domain (body: `{"domain": "yourdomain.com"}`)
- `GET /v1/projects/:id/domains`: List domains
- `GET /v1/projects/:id/domains/:domainId`: Get domain with DNS instructions
- `DELETE /v1/projects/:id/domains/:domainId`: Remove domain

## sota Enterprise accounts

Call the `get-account` tool first. On a sota Enterprise account (company label `<label>`):

- The app lives at `https://<app>.<label>.sota.io` behind the company's Microsoft 365 sign-in (sota Access). Never build a login.
- Key users on `X-Sota-Access-User-Id`; `X-Sota-Access-Email` (can be the `onmicrosoft.com` sign-in name) and `X-Sota-Access-Name` are for display only.
- No role in the headers: keep a roles table keyed by the user id in the app's database and check roles by user id only. The e-mail is not a trust anchor; use it once to bootstrap the first admin (only while no admin exists, from an env var such as `ADMIN_EMAILS`, lower-cased), then clear the variable; further admins are appointed in the app by an admin. Never trust a role from the browser, never hard-code addresses.
- Fail closed (401) without `X-Sota-Access-User-Id`, EXCEPT the health path `GET /health`, which must answer 2xx (best 200) directly, without a redirect and with no data: the health gate calls it (`GET /` only when `/health` answers 404) and the edge then checks the path on which the gate got a direct 2xx (otherwise `/`), both without identity. A 3xx there passes the deploy, but the edge then checks `/`, which fails closed: the app is marked down. Every other path follows the fail-closed rule (and, on a password-protected app, the password-visitor rule below).
- Sign out: `/.sota/access/logout`. Every path under `/.sota/` belongs to sota (sign-in, connectors). No public paths yet (no webhooks from outside).
- After a deploy only approved people with "All apps, including new ones" can open the app; everyone else needs the owner or an admin to approve them and tick the app under Users & access in the dashboard. MCP cannot do that: tell the human.

Full checklist: the `enterprise-app-checklist` prompt or https://sota.io/docs/enterprise/build-with-ai

## Password-protected Enterprise apps

- The owner or an admin can protect an Enterprise app with one shared password instead of the company sign-in (sota dashboard, the app's Access tab), for example to show it before the Microsoft sign-in is set up. Modes: company sign-in (default), password, company sign-in or password.
- The rule for the app: With X-Sota-Access-Method: password the visitor is whoever holds the app's shared password, not a person: the app gets no X-Sota-Access-User-Id, e-mail or name. Serve the view meant for everyone with the password, or refuse; never invent a user. X-Sota-Access-Method: sso means a signed-in person with the usual headers.
- So an app that accepts password visitors must not answer 401 just because `X-Sota-Access-User-Id` is missing; the fail-closed rule stays as it is for the company sign-in. Calls without a password session (webhooks, scripts, other apps) get 401 from sota; the Microsoft sign-in is not offered on a password-only app; `/.sota/access/logout` signs a password visitor out.
- MCP reads the mode only (`get-status` and `deploy` print "Access: …" while sota has the feature switched on). No tool sets or reads a password, and never ask the person for it in the chat: it would stay in the transcript.
- The exact rule is `PASSWORD_VISITOR_RULE` in `src/lib/guide.ts`. Details: https://sota.io/docs/enterprise/app-password

## Connectors on Enterprise apps (being rolled out, not available yet)

- A claude.ai artifact that uses connectors (`window.claude.use("mcp")`) can become a sota Enterprise app with its calls unchanged. Follow the rules `get-account` returns; it returns them only once sota has connectors switched on (`GET /v1/account` `connectors_enabled: true`). Without that, tell the human connectors are not on yet.
- In short: keep the page, load `<script src="/.sota/claude.js"></script>` before the app's scripts (`use("mcp")` and `use("user")`; every other capability resolves `null`), write `sota.connectors.json` at the project root (`{"version": 1, "connectors": [{"server": "<name as in claude.ai>", "tools": ["<tool>"]}]}`), deploy as a static app (port 8080, `GET /health` 200), no secrets in any file.
- The file asks; it never grants. After the deploy, `deploy`, `get-status` and `get-connectors` list what is still to do under "Still to do (tell the human)": only the owner or an admin can register and allow connectors, in the dashboard. MCP cannot.
- The exact lines are `CONNECTOR_CONTRACT` in `src/lib/guide.ts`, word for word on https://sota.io/docs/enterprise/build-with-ai and https://sota.io/docs/enterprise/connectors.

## Language models on Enterprise apps (being rolled out, not available yet)

- The owner or an admin stores the company's own provider keys once per account (dashboard → Enterprise → Models). Every app of the account then gets them as environment variables at its next deploy, redeploy, rollback or move: `ANTHROPIC_API_KEY` + `ANTHROPIC_MODEL`, `OPENAI_API_KEY` + `OPENAI_MODEL`, `MISTRAL_API_KEY` + `MISTRAL_MODEL`, `OPENAI_COMPATIBLE_BASE_URL` + `OPENAI_COMPATIBLE_API_KEY` + `OPENAI_COMPATIBLE_MODEL`, plus `SOTA_MODELS` (JSON with the connections, default models and variable names, never a key).
- `get-account` shows the connections and the rules only when `GET /v1/account` says `models_enabled: true`. When it lists a connection, never ask the user for a provider key and never put one into code, an uploaded file or `set-env`. When there is none for the provider the app needs, tell the human: the owner or an admin adds it. MCP cannot add, read or change a model key.
- The official clients read `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` and `MISTRAL_API_KEY` by themselves; read the model id from `ANTHROPIC_MODEL` (and the others); pass `OPENAI_COMPATIBLE_BASE_URL` and `OPENAI_COMPATIBLE_API_KEY` to an OpenAI client explicitly. sota never sets `ANTHROPIC_BASE_URL`, `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_CUSTOM_HEADERS`, `OPENAI_BASE_URL`, `OPENAI_ORG_ID` or `OPENAI_PROJECT_ID`.
- An app's own variable of the same name wins. A change reaches a running app only with `redeploy` or a deploy, not with a restart. `deploy` and `get-status` print a Models block (names, overrides, "Redeploy needed"); `get-env` lists the account names under "From the account" and never shows their values.
- Usage and cost are in the provider's console; sota does not count or bill them. Whoever can deploy code into the app can read its environment, including these keys.
- The exact lines are `MODEL_RULES` in `src/lib/guide.ts`, word for word on https://sota.io/docs/enterprise/build-with-ai. Details: https://sota.io/docs/enterprise/models

## Network

- Outgoing: TCP and UDP to any port, ping works, IPv4 only (no IPv6). DNS: 8.8.8.8 and 1.1.1.1, so company-internal DNS names do not resolve. Mail: outgoing mail ports are not guaranteed; use a mail provider's HTTPS API or port 587; never port 25.
- Enterprise: every outgoing connection comes from the company server's one fixed public IPv4 (`get-account` "Outgoing IP", `GET /v1/account` `enterprise.outgoing_ipv4`). To reach an internal system, the company's IT allows that address for that port and the app uses TLS. No VPN, no tunnel.
- Incoming: HTTPS on 443 only, to the one `PORT` (HTTP/1.1 at the app). WebSockets and SSE are supported by the edge (heartbeat every 30 to 60 s, reconnect after a deploy; on Enterprise a session ends after 1 h idle / 8 h, so a reconnect can lead to the sign-in). No raw TCP/UDP, no second port. A request including its body must arrive within 60 s (else 502).
- Details: https://sota.io/docs/enterprise/network (the lines in `src/lib/guide.ts` `NETWORK_FACTS` are word for word on that page).

## Deployment Workflow for AI Agents

```
0. get-account                    → Enterprise or not, limits, contract
1. create-project "My App"        → get project_id
2. (write your app code)          → must listen on PORT
3. deploy project_id ./my-app     → uploads, builds, waits for running/failed (≤ 40 s)
4. get-status wait_for=finished   → only if deploy said "not finished"
5. get-logs project_id            → build log when it failed
6. App is live!                   → https://{slug}.sota.io
```

## Common Patterns

### Node.js + PostgreSQL (Express)
```javascript
import express from 'express';
import pg from 'pg';

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const app = express();
app.listen(process.env.PORT || 8080);
```

### Python + PostgreSQL (FastAPI)
```python
import os, databases
database = databases.Database(os.environ["DATABASE_URL"])
# App must listen on PORT (default 8080)
```

### Next.js
```javascript
// next.config.js: add standalone output
module.exports = { output: 'standalone' }
// DATABASE_URL available in server components/API routes via process.env
```

## Troubleshooting

| Problem | Solution |
|---------|----------|
| Container crashes on startup | App must listen on PORT env var (8080 for auto-detected, or from Dockerfile EXPOSE). Check with `get-logs`. |
| Database connection refused | DATABASE_URL is auto-injected. Don't hardcode connection strings. |
| Build fails | Check `get-logs` for missing dependencies or build errors. |
| App not accessible | Use `get-status`: it must show "running". Check health check (60s timeout). |
| Env vars not applied | Changing env vars requires a restart. Call `redeploy`. |
| Deploy failed: health check | The reason names the status the app answered on `/health` (e.g. `HTTP 500`), or connection refused / timeout / exited. |
| Images missing after deploy | Inline files: pass binary files as `{ "content": "<base64>", "encoding": "base64" }`. |
| Next.js NEXT_PUBLIC_* empty | `set-env` values are not visible at build time; put them in a committed `.env.production`. |
| Migrations not running | Start script must chain migration before server. Example: `"start": "npx prisma db push && node server.js"` |
| `prepared statement already exists` | PgBouncer conflict: add `?pgbouncer=true` to DATABASE_URL in Prisma schema. |

## Links

- Docs: https://sota.io/docs
- API Reference: https://sota.io/docs/api/overview
- PostgreSQL Guide: https://sota.io/docs/guides/postgresql
- GitHub: https://github.com/sota-deploy
- AI context file: https://sota.io/llms.txt
