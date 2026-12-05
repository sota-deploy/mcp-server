/**
 * The build and identity contract an agent must follow on sota.io, in one
 * place. The server instructions, the tool
 * descriptions, the get-account tool, the enterprise-app-checklist prompt and
 * the docs page web/src/app/docs/enterprise/build-with-ai/page.mdx all state
 * it with these exact lines; test/guide.test.mjs fails when the docs page and
 * this file drift apart.
 *
 * Every line is Markdown and keeps anything in angle brackets inside
 * backticks, so the same text renders in MDX.
 */

/** Rules for every sota app (Enterprise or not). */
export const BUILD_CONTRACT: readonly string[] = [
  'One project runs one container with one web process. There is no second service, no worker container and no persistent disk: files written inside the container are lost on every deploy, so keep state in the database.',
  'Build: a `Dockerfile` in the project root wins. Without one, sota accepts Node.js (a `package.json`; Next.js when there is a `next.config.*`) and Python (`requirements.txt` or `pyproject.toml`) and builds them with railpack. Any other language needs a `Dockerfile`.',
  'Listen on `0.0.0.0` and the port in the `PORT` environment variable: 8080 for detected frameworks, the `EXPOSE` port of a Dockerfile.',
  'Health gate: after the build, sota calls `GET /health` inside the container, and `GET /` when `/health` answers 404, without any identity headers. It must answer 2xx or 3xx within 60 seconds, or the deploy fails and the previous version keeps running.',
  'Database: the first deploy creates a PostgreSQL 17 database and injects `DATABASE_URL` plus `PGHOST`, `PGPORT`, `PGUSER`, `PGPASSWORD` and `PGDATABASE`. Run migrations at start, make them safe to run twice and keep them backwards compatible: during a deploy the previous version keeps serving on the same database until the new one passes the health gate.',
  'PgBouncer: `DATABASE_URL` goes through PgBouncer in transaction mode, so each transaction may run on another server connection. These do not work through it: `LISTEN`/`NOTIFY` (notifications never arrive), session `SET` (it is lost and leaks to other clients: use `SET LOCAL` inside a transaction) and session advisory locks (use `pg_advisory_xact_lock` inside a transaction). Driver settings that stay correct with it: psycopg 3 `prepare_threshold=None`; asyncpg `statement_cache_size=0`; SQLAlchemy with psycopg `connect_args={"prepare_threshold": None}`, with asyncpg `connect_args={"statement_cache_size": 0}`; node-postgres as it is, without named queries (`{ name: ... }`); postgres.js `prepare: false`; Go pgx `default_query_exec_mode=exec` in the connection string, never `describe_exec`; Prisma `?pgbouncer=true`.',
  'Settings and secrets: `set-env`, then `redeploy` (the running image again with the new values, no build) or a deploy of new code; a running app does not see a change before that. They are only available at runtime, never at build time. Public build-time values such as `NEXT_PUBLIC_*` belong in `.env.production`; secrets never go into an uploaded file. `get-env` shows values masked; do not reveal a secret into the conversation unless the user asks for it.',
  'Uploads from a folder (local MCP server): `.git`, `node_modules`, `.DS_Store`, `.sota.json`, `__pycache__`, `.venv`, `*.log` and the local env files `.env`, `.env.local`, `.env.*.local` and `.envrc` are always left out. A `.sotaignore` in the root is used when it exists (an empty one uploads everything else); otherwise the `.gitignore` is used, but `.env.production` and `.env.example` are uploaded even when it lists them. Add a `.sotaignore` before deploying a folder that holds notes, credentials or data that must not leave the machine. A `git_url` deploy uploads the tracked files and reads only a `.sotaignore`. Inline files (the only mode of the hosted connector): at most 200 files and 10 MB after decoding; text as a string, binary files such as images as `{ "content": "<base64>", "encoding": "base64" }`.',
  'Waiting and logs: `deploy` and `redeploy` wait on the server for the result (40 seconds by default, at most 50); when the result says the deployment is still running, call `get-status` with `wait_for: "finished"`, which waits again, instead of polling. A failed deploy names the HTTP status the app answered on its health path, or that nothing answered. `get-logs` shows the build and deploy log. Logs of the running app are not available yet.',
];

/**
 * Phase 111 (RESEARCH R4, APW-09): who a visitor of a password-protected
 * Enterprise app is. Stated word for word in ENTERPRISE_CONTRACT (after the
 * fail-closed rule, which stays as it is for the company sign-in), the server
 * instructions, the deploy tool's rules and the docs pages app-identity,
 * build-with-ai and app-password (test/app-access.test.mjs).
 */
export const PASSWORD_VISITOR_RULE =
  'With X-Sota-Access-Method: password the visitor is whoever holds the app\'s shared password, not a person: the app gets no X-Sota-Access-User-Id, e-mail or name. Serve the view meant for everyone with the password, or refuse; never invent a user. X-Sota-Access-Method: sso means a signed-in person with the usual headers.';

/** Extra rules for an app on a sota Enterprise account. */
export const ENTERPRISE_CONTRACT: readonly string[] = [
  'Address: a project named `app` gets the slug `<label>-app` and the one URL `https://app.<label>.sota.io`. There is no `<slug>.sota.io` address.',
  'Sign-in: sota Access signs people in with the company\'s Microsoft 365 on every path before a request reaches the app. Do not build a login, sign-up, password reset or session handling.',
  'Identity: every signed-in request carries `X-Sota-Access-User-Id`, a stable UUID: key everything per user on it (stored rows, owners, roles, audit entries). `X-Sota-Access-Email` and `X-Sota-Access-Name` are for display: the e-mail can be the tenant sign-in name such as `name@company.onmicrosoft.com` instead of the mailbox, and it can change. Never use the e-mail as a key.',
  'Roles: the headers carry no role. Store roles in a table in the app\'s own database keyed by the user id, for example `user_roles (user_id uuid primary key, role text not null)`, and check them by user id only. The e-mail is not a trust anchor: it can change, it can be the tenant sign-in name, and an address can later belong to someone else. Bootstrap the first admin once: while the table holds no admin, the first person whose lower-cased `X-Sota-Access-Email` is listed in an environment variable such as `ADMIN_EMAILS` becomes admin, stored under their user id; then clear the variable (`set-env` with an empty value, then `redeploy`). Further admins are appointed inside the app by an existing admin. Never trust a role sent by the browser (header, cookie, query parameter or form field), and never hard-code e-mail addresses or user ids in the code.',
  'Fail closed: every route that shows or changes data answers 401 when `X-Sota-Access-User-Id` is missing. Only the health path (`GET /health`) answers without it, and it shows no data.',
  `Password visitors: the owner or an admin can protect an app with one shared password instead of the company sign-in (sota dashboard, the app's Access tab; MCP cannot set or read the password). ${PASSWORD_VISITOR_RULE} So an app that accepts password visitors must not answer 401 to them only because \`X-Sota-Access-User-Id\` is missing: the fail-closed rule above is for the company sign-in. Calls without a password session (webhooks, scripts, other apps) never reach such an app: sota answers them with 401, or with a redirect to its password page for a browser's page request. While an app accepts only the password, the Microsoft sign-in is not offered for it. \`/.sota/access/logout\` signs a password visitor out.`,
  'Health without identity: sota\'s own probes send no identity headers and never come from a visitor. The health gate calls `GET /health` (`GET /` only when `/health` answers 404), and the edge then checks the path on which the gate got a direct 2xx (otherwise `/`) every 30 seconds (redirects not followed). The health path must answer 2xx (best 200) directly, without identity headers and without a redirect, and must not expose data. A 3xx (or a redirect to a 2xx) passes the deploy, but the edge then checks `/`, which fails closed: the app is marked down and nobody can open it. Every other path follows the fail-closed rule above.',
  'Sign out: link to `/.sota/access/logout`. Paths under `/.sota/` belong to sota (the sign-in, and connectors with `/.sota/connect/` and `/.sota/claude.js`): the app must not use them for its own pages or files.',
  'No public paths yet: webhooks, API clients and scripts without a browser cannot reach the app, and `POST`, `PUT`, `PATCH` or `DELETE` requests from other websites are refused.',
  'Calls between apps: the platform does not support them. The names of other apps do not resolve inside an app. A direct call to another app by its address is unsupported, skips the sign-in and can carry any identity header, so never treat such a call as a signed-in user. Apps that need the same code get it built into each app; apps that need each other\'s data belong in one app.',
  'Local development: the headers are missing on your machine. Use a fixed test user behind a development-only switch that is off in the deployed app.',
  'Team: the owner invites colleagues (dashboard → Team) as developer or admin. They accept the invitation in the dashboard and then work with their own sign-in, in the dashboard and in this connector (for the local MCP server or the CLI they create a team key in the dashboard; their other API keys do not act on shared apps); get-account then names the account and their role, and list-projects shows the apps shared with them. Developers and admins deploy, roll back, redeploy, read logs and source, set env vars and use the database; they cannot delete apps, delete databases or change domains. Admins also create new apps in the account up to its app limit (create-project; the app belongs to the account, only the owner deletes it) and manage Users & access and developers in the dashboard; developers cannot create apps. A new app is visible at once to admins, to developers with all apps and to app users with "All apps"; everyone else gets it ticked.',
];

/**
 * Network facts (Phase 109-01): design facts read from code and configuration,
 * plus measurements on the dev platform (same edge and container set-up),
 * which the lines name as such. The docs page web/src/app/docs/enterprise/network
 * states the same lines word for word (test/guide.test.mjs).
 */
export const NETWORK_FACTS: readonly string[] = [
  'Outgoing: an app may open TCP and UDP connections to any internet address and port, and ping works. IPv4 only: an app has no IPv6 route, so connect to an IPv4 address or let the client fall back to IPv4.',
  'DNS: apps resolve names through the public resolvers 8.8.8.8 and 1.1.1.1. Names that exist only in a company\'s internal DNS do not resolve; use a public name or the IP address.',
  'Mail: sota sends no mail for an app, and outgoing mail ports are not guaranteed (the hosting provider blocks port 25 and 465 on some servers). Use the HTTPS API of a mail provider, or port 587 (submission with STARTTLS) to the company\'s own mail service.',
  'Outgoing IP: on a sota Enterprise account every outgoing connection of every app comes from one fixed public IPv4 address, the address of the company\'s own server, which no other sota customer uses. get-account shows it as "Outgoing IP" and the owner sees it on the Enterprise page of the dashboard. It stays the same as long as the server exists. An ordinary sota app shares its outgoing address with other customers.',
  'Company systems: to reach a database or API inside the company network, the company\'s IT allows the outgoing IP in its firewall for that one port, and the app connects over TLS (for example `sslmode=verify-full`, SQL Server with `Encrypt=true`). There is no VPN, no tunnel and no private link to a company network.',
  'Incoming: only HTTPS on port 443 of the app\'s URL reaches an app (port 80 redirects to HTTPS). It arrives at the one port in `PORT` as HTTP/1.1; browsers may use HTTP/2 to sota. Other ports, raw TCP, UDP and HTTP/3 are not reachable from outside.',
  'WebSockets and Server-Sent Events are supported by the sota edge (wss:// on the app\'s own URL). On sota Enterprise the sign-in is checked when a connection opens, and a session ends after 1 hour without requests and after 8 hours at the latest: a client must expect a reconnect to lead to the sign-in. Send a heartbeat (a message or an SSE comment) every 30 to 60 seconds, and reconnect after a deploy, because the new version runs in a new container.',
  'Limits: a request including its body must reach sota within 60 seconds, or it ends with 502 (an edge setting); split or resume large uploads. Responses may take longer: on the platform\'s test environment, which runs the same edge and container set-up, an answer after 400 seconds and an SSE stream of 6 minutes arrived.',
];

/**
 * From a claude.ai artifact that uses connectors to a sota app (Phase 109-11,
 * D12). Shown by get-account and the checklist prompt only when GET
 * /v1/account answers `connectors_enabled: true` (the platform switch
 * CONNECT_ENABLED is on and the person owns or is a member of an Enterprise
 * account; there is no per-account switch). The docs page
 * web/src/app/docs/enterprise/build-with-ai states the same lines word for
 * word (test/guide.test.mjs); web/src/app/docs/enterprise/connectors explains
 * them for owners, colleagues and developers.
 */
export const CONNECTOR_CONTRACT: readonly string[] = [
  'Artifacts with connectors: a claude.ai artifact that calls `window.claude.use("mcp")` runs as a sota Enterprise app with its calls unchanged. Keep the page and load `<script src="/.sota/claude.js"></script>` before the app\'s own scripts. It provides `claude.use("mcp")` and `claude.use("user")` with the artifact interface; `use("mcp")` resolves `null` until the owner allows at least one connector for the app. Every other capability resolves `null` on sota: `sample`, `db`, `artifact`, `room`, `assets`, `files`, `comments`, `tts`, `dictation`, `desktop` and `downloads`. Keep the artifact\'s fallback for them; data the app must keep belongs in the app\'s own PostgreSQL database, through a small backend that uses `DATABASE_URL`.',
  'Write `sota.connectors.json` at the project root from the artifact\'s connector declaration: `{"version": 1, "connectors": [{"server": "<name as in claude.ai>", "tools": ["<tool>"]}]}`. Leave out `tools` when the app does not say which; the artifact\'s own `capabilities.mcp` declaration may be added as it is under `"artifact"`. Use the connectors\' display names from claude.ai: the owner registers the company\'s connectors on sota under the same names or as aliases. At most 20 connectors, 100 tools each and 64 KiB. The file asks; it never grants anything, and a problem in it never fails the deploy.',
  'Deploy the page as a static app: a `Dockerfile` that serves the files on port 8080 (for example `nginx:alpine` with `listen 8080` and `EXPOSE 8080`) and answers `GET /health` with 200. No API key, token or connector secret belongs in the page or in any uploaded file: sota holds every connection, and neither the page nor the app\'s container ever sees a connector token.',
  'After the deploy, `deploy` (after its wait), `get-status` and `get-connectors` list what the app asks for, what is allowed and, under "Still to do (tell the human)", what is missing, plus any problem sota found in `sota.connectors.json`. Tell the human exactly those steps: the owner or an admin registers missing connectors (dashboard → Connectors) and allows them for this app (project page → Connectors tab); tools that can change data need their own tick, and such a tool stops working when the connector changes it, until it is ticked again (read-only tools keep working). MCP cannot do any of this.',
  'Each colleague connects each connector that signs in per person once: the first call waits while sota\'s dialog asks in the page; Continue opens a pop-up on the company\'s connect page `https://connect.<label>.sota.io` (behind the company sign-in), where the person allows it and then signs in to the connector itself. The waiting call then runs with that person\'s own account. If the person declines, or nobody answers for about 10 minutes, the call rejects with `consent_required`; the app\'s code needs no change. A connector set up with one shared credential for the whole account asks nobody. Everyone sees and withdraws their own connections under My connections (`/.sota/connect/my` on any of the company\'s apps).',
  'Codes and results are those of the artifact runtime: a call outside the app\'s allow list rejects with `not_in_manifest`, a tool the person has not agreed to yet brings up sota\'s dialog first (declined: `consent_required`), an unknown connector name rejects with `server_not_connected`, a connector the owner turned off with `blocked_by_policy`, a lapsed sign-in the person did not renew with `needs_reauth`, and sota\'s own rate limit with `rate_limited`; results are the artifact envelope (`content`, `structuredContent`, `payload`). Render connector content as text or with the app\'s own escaping: it comes from a third party.',
  'Not supported yet: asking Claude from the page (`sample`), file arguments (`$file`, rejected with `capability_disabled`), calls to connectors from the app\'s backend (only the app\'s pages call them), and MCP servers that are only reachable inside the company network. A connector is a public MCP server reached over HTTPS.',
  'What still breaks a converted artifact, and the fix: a chat artifact\'s flat `window.claude.complete(…)` does not exist on sota and throws, so move model calls to the app\'s backend. Load the script as a plain classic `<script src="/.sota/claude.js"></script>` in `<head>`, without `async`, `defer` or `type="module"`, so `window.claude` exists before the app\'s own code runs, and reach connectors only through `await claude.use("mcp")`, never `window.claude.mcp`. An app Content-Security-Policy needs `img-src data:` for the `use("user")` avatar. Do not send `Cross-Origin-Opener-Policy: same-origin` from the app (it cuts the consent pop-up off from the page; sota\'s dialog then offers to open the page again). Errors are plain objects: test `e.code`, not `e instanceof Error`.',
  'At the time of writing, Notion, Linear, Stripe and Zapier let sota register itself as a client, so the owner only adds them; Atlassian works once the company\'s Atlassian site admin allows sota\'s domain. Microsoft 365, Google Workspace, GitHub, Slack, HubSpot and Asana need an OAuth app that the company creates once with the redirect URI `https://connect.sota.io/oauth/callback`; the owner pastes its client id and secret. Anthropic\'s own connectors cannot be used outside claude.ai. A vendor can change its rules at any time, so this is no promise for any third-party server. Details: https://sota.io/docs/enterprise/connectors',
];

/**
 * Language models with the company's own provider keys (Phase 110 stage A,
 * LLM-A-13). Shown by get-account and the checklist prompt only when GET
 * /v1/account answers `models_enabled: true` (the platform switch
 * MODELS_ENABLED is on and the account the answer describes is sota
 * Enterprise). The docs page web/src/app/docs/enterprise/build-with-ai states
 * the same lines word for word (test/guide.test.mjs).
 */
export const MODEL_RULES: readonly string[] = [
  'On a sota Enterprise account the owner or an admin stores the company\'s own provider keys once, on Enterprise → Models in the sota dashboard. Every app of the account then gets them as environment variables at its next deploy or redeploy: `ANTHROPIC_API_KEY` and `ANTHROPIC_MODEL`, `OPENAI_API_KEY` and `OPENAI_MODEL`, `MISTRAL_API_KEY` and `MISTRAL_MODEL`, and for an OpenAI-compatible endpoint `OPENAI_COMPATIBLE_BASE_URL`, `OPENAI_COMPATIBLE_API_KEY` and `OPENAI_COMPATIBLE_MODEL`.',
  'When get-account lists a model connection, never ask the user for a provider key and never put one into code, an uploaded file or set-env. The official clients read `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` and `MISTRAL_API_KEY` by themselves; read the model id from `ANTHROPIC_MODEL` (and the others) instead of hard-coding it; pass `OPENAI_COMPATIBLE_BASE_URL` and `OPENAI_COMPATIBLE_API_KEY` to an OpenAI client explicitly.',
  'When the account has no connection for the provider the app needs, tell the human: the owner or an admin adds it on Enterprise → Models. MCP cannot add, read or change a model key.',
  '`SOTA_MODELS` is JSON with the connections the app got, their default models and variable names (never a key): read it to see what is available.',
  'An app\'s own variable of the same name wins over the account\'s. To use the account\'s connection, remove that variable (ask the human) and redeploy. Changes reach a running app only with redeploy or a deploy.',
  'Calls go from the app straight to the provider, on the company\'s own provider account: usage and cost are in the provider\'s console; sota does not count or bill them. Anyone who can deploy code to the app can read its environment, including these keys.',
  'Not in this version: several keys for one provider; Anthropic keys scoped to a whole organization (they need a workspace header, and sota sets no extra header variables such as `ANTHROPIC_CUSTOM_HEADERS`; use a key scoped to one workspace); choosing Mistral\'s EU server through a variable (the app sets it in code). Details: https://sota.io/docs/enterprise/models',
];

/** What the owner does after a deploy, before anyone can open the app. */
export const ENTERPRISE_ACCESS_STEPS: readonly string[] = [
  'A new app opens right away only for people approved with "All apps, including new ones" in Users & access; nobody else can open it yet, the owner included.',
  'The person opens the app URL once and signs in with Microsoft 365. This creates an access request.',
  'The account owner signs in to the sota dashboard, opens Users & access, approves the person and ticks this app.',
  'The person reloads the app. People approved earlier also need this app ticked.',
  'While sota is reachable, changes in Users & access reach the sign-in within about 15 seconds (the sign-in gateway refreshes its access list every 15 seconds), in both directions: a restored grant opens the app on the next reload, a removed grant or a block ends access also in an open session. If the gateway cannot refresh, it keeps its last list until it can.',
  'API keys and MCP cannot approve people or change grants: tell the human what to do instead.',
];

export const DOCS = {
  buildWithAi: 'https://sota.io/docs/enterprise/build-with-ai',
  identity: 'https://sota.io/docs/enterprise/app-identity',
  limits: 'https://sota.io/docs/enterprise/limits',
  network: 'https://sota.io/docs/enterprise/network',
  connectors: 'https://sota.io/docs/enterprise/connectors',
  models: 'https://sota.io/docs/enterprise/models',
  appPassword: 'https://sota.io/docs/enterprise/app-password',
  mcpTools: 'https://sota.io/docs/mcp/tools',
} as const;

/**
 * Server instructions (MCP `initialize`). Short on purpose: clients put them
 * into the agent's context; the details come from get-account.
 */
export const SERVER_INSTRUCTIONS = [
  'sota.io deploys web apps (EU, Germany). Before you write or deploy code for the user, call get-account once: it says whether the account is a sota Enterprise account and returns the build contract the app must follow.',
  'Every app: one container, one web process, listen on the PORT env var, answer GET /health (or GET /) with 2xx/3xx within 60 s, no persistent disk, DATABASE_URL via PgBouncer in transaction mode.',
  'Enterprise accounts: the company sign-in sits in front of every path, so never build a login; key users on X-Sota-Access-User-Id (the e-mail is for display), keep roles in the app database keyed by that id, fail closed without the headers except on GET /health, which must answer 200 without identity. After a deploy only approved people with "All apps" can open the app; everyone else needs the owner or an admin to approve them and tick the app under Users & access in the dashboard; MCP cannot do that, so tell the human.',
  `Password-protected Enterprise apps (the owner sets the shared password in the dashboard; MCP cannot set or read it): ${PASSWORD_VISITOR_RULE}`,
  'Network: apps reach the internet over IPv4 (TCP, UDP; no IPv6; mail ports not guaranteed: use a mail API or 587), and on Enterprise every outgoing connection comes from the company server\'s one fixed IPv4 (get-account, "Outgoing IP"): a company firewall allows that address to let an app reach internal systems over TLS; there is no VPN or tunnel. Incoming is HTTPS on 443 only, to the PORT, WebSockets and SSE included; a request body must arrive within 60 s. Details: get-account or https://sota.io/docs/enterprise/network.',
  'A claude.ai artifact that uses connectors (window.claude.use("mcp")) can become a sota Enterprise app with its calls unchanged: call get-account, which gives the conversion rules once sota has connectors switched on.',
  'Language models: when get-account lists model connections, never ask the user for a provider key (apps get ANTHROPIC_API_KEY and the like from the account at deploy); if none exists, tell the owner to add one on Enterprise → Models.',
  'deploy and redeploy wait for the result (bounded); if a result says the deployment is still running, call get-status with wait_for "finished" instead of polling. After set-env, call redeploy to apply it. get-env masks values: reveal one only when the user asks.',
].join('\n\n');

export function bullets(lines: readonly string[]): string {
  return lines.map((l) => `- ${l}`).join('\n');
}

export function numbered(lines: readonly string[]): string {
  return lines.map((l, i) => `${i + 1}. ${l}`).join('\n');
}

/**
 * The Enterprise checklist (prompt + get-account). connectors: the account
 * answer says connectors_enabled (GET /v1/account); only then the
 * "from artifact to sota app" rules are part of it. models: the account
 * answer says models_enabled; only then the language model rules are.
 */
export function enterpriseChecklist(opts: { connectors?: boolean; models?: boolean } = {}): string {
  const connectors = opts.connectors
    ? ['', '## Artifacts with connectors (from claude.ai to a sota app)', bullets(CONNECTOR_CONTRACT)]
    : [];
  const models = opts.models ? ['', '## Language models (the company\'s own provider keys)', bullets(MODEL_RULES)] : [];
  return [
    '# Enterprise app checklist (sota.io)',
    '',
    '## Every sota app',
    bullets(BUILD_CONTRACT),
    '',
    '## On a sota Enterprise account',
    bullets(ENTERPRISE_CONTRACT),
    '',
    '## After the deploy: who can open the app',
    numbered(ENTERPRISE_ACCESS_STEPS),
    '',
    '## Network',
    bullets(NETWORK_FACTS),
    ...connectors,
    ...models,
    '',
    `Docs: ${DOCS.buildWithAi} · network ${DOCS.network}${opts.connectors ? ` · connectors ${DOCS.connectors}` : ''}${opts.models ? ` · models ${DOCS.models}` : ''}`,
  ].join('\n');
}
