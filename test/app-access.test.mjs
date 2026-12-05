// Phase 111-07 (APW-15, APW-17): password protection per sota Enterprise app,
// as assistants see it. MCP reads the access mode only; no tool sets or reads
// a password (the password would land in a chat transcript). The app contract
// carries the password-visitor rule. Run with: npm test (builds dist/ first).

import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { existsSync, readFileSync } from 'node:fs';

process.env.SUPABASE_JWT_SECRET = 'test-secret-for-app-access-tests-only-0123456789';
process.env.SOTA_API_URL = 'http://127.0.0.1:9'; // never reached
delete process.env.DATABASE_URL;

const { McpServer } = await import('@modelcontextprotocol/sdk/server/mcp.js');
const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
const { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js');
const { StdioClientTransport } = await import('@modelcontextprotocol/sdk/client/stdio.js');
const guide = await import('../dist/lib/guide.js');
const { accessLine } = await import('../dist/lib/app-access.js');
const { renderAccount } = await import('../dist/tools/account.js');
const { registerStatusTool } = await import('../dist/tools/status.js');
const { registerDeployTool } = await import('../dist/tools/deploy.js');
const { app } = await import('../dist/http-app.js');

/** The rule as 111-07's plan states it, word for word. */
const RULE =
  "With X-Sota-Access-Method: password the visitor is whoever holds the app's shared password, not a person: the app gets no X-Sota-Access-User-Id, e-mail or name. Serve the view meant for everyone with the password, or refuse; never invent a user. X-Sota-Access-Method: sso means a signed-in person with the usual headers.";

const ENTERPRISE = {
  user_id: 'u1',
  plan: { name: 'enterprise', max_projects: 10, max_databases: 10, max_custom_domains: 0, max_builds_per_day: 100, max_memory_mb: 512, max_cpu_millicores: 1000, max_deploy_bytes: 500 * 1024 * 1024 },
  usage: { projects: 1, max_projects: 10, databases: 1, max_databases: 10, domains: 0, max_custom_domains: 0 },
  enterprise: {
    customer_label: 'yourcompany',
    landing_url: 'https://yourcompany.sota.io',
    app_host_pattern: '<app>.yourcompany.sota.io',
    app_limit: 10,
    apps_used: 1,
    server_status: 'active',
    outgoing_ipv4: '203.0.113.7',
    sign_in_state: 'not_set_up',
    users_and_access_url: 'https://sota.io/dashboard/enterprise/users',
    sign_in_setup_url: 'https://sota.io/dashboard/enterprise/sign-in',
  },
};

const MODES = [
  ['sso', 'Access: company sign-in'],
  ['password', 'Access: password'],
  ['sso_and_password', 'Access: company sign-in or password'],
];

function fakeSota(project) {
  return {
    async getProject() {
      return project;
    },
    async deploy() {
      return { id: 'dep-1', status: 'pending' };
    },
    async listDeployments() {
      return [{ id: 'dep-1', status: 'running', created_at: 'now', url: project.url }];
    },
  };
}

function project(access) {
  return {
    id: 'p1', name: 'notes', slug: 'yourcompany-notes', url: 'https://notes.yourcompany.sota.io',
    ...(access ? { enterprise_access: access } : {}),
  };
}

async function connect(register) {
  const server = new McpServer({ name: 't', version: '0' });
  register(server);
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(b);
  const client = new Client({ name: 'c', version: '0' });
  await client.connect(a);
  return { client, close: () => Promise.all([client.close(), server.close()]) };
}

function text(result) {
  return result.content.map((c) => c.text).join('\n');
}

test('the password-visitor rule is in the Enterprise contract, the server instructions and the deploy rules', async () => {
  const line = guide.ENTERPRISE_CONTRACT.find((l) => l.includes(RULE));
  assert.ok(line, 'ENTERPRISE_CONTRACT lacks the rule');
  // Next to the fail-closed rule, which stays as it is.
  const failClosed = guide.ENTERPRISE_CONTRACT.findIndex((l) => l.startsWith('Fail closed:'));
  assert.equal(guide.ENTERPRISE_CONTRACT.indexOf(line), failClosed + 1, 'the rule follows the fail-closed rule');
  assert.ok(guide.ENTERPRISE_CONTRACT[failClosed].includes('answers 401 when `X-Sota-Access-User-Id` is missing'));
  assert.ok(guide.SERVER_INSTRUCTIONS.includes(RULE), 'server instructions lack the rule');
  // Its own paragraph right after the Enterprise one (which holds the
  // fail-closed rule), with its own budget of 450 characters.
  const paragraphs = guide.SERVER_INSTRUCTIONS.split('\n\n');
  const at = paragraphs.findIndex((p) => p.startsWith('Password-protected Enterprise apps'));
  assert.ok(at > 0 && paragraphs[at - 1].startsWith('Enterprise accounts:') && paragraphs[at].includes(RULE));
  assert.ok(paragraphs[at].length <= 450, `length ${paragraphs[at].length}`);
  assert.ok(guide.enterpriseChecklist().includes(RULE), 'checklist lacks the rule');
  assert.ok(!/[<>{}]/.test(line.replace(/`[^`]*`/g, '')), 'angle bracket outside backticks (MDX)');

  const { client, close } = await connect((s) => registerDeployTool(s, fakeSota(project())));
  try {
    const { tools } = await client.listTools();
    assert.ok(tools[0].description.includes(RULE), 'deploy rules lack the rule');
  } finally {
    await close();
  }
});

test('get-account names password protection, the dashboard and that MCP cannot set or read it', () => {
  const out = renderAccount(ENTERPRISE);
  for (const s of ['protect an app with one shared password', 'Access tab', 'MCP cannot set or read the password', RULE]) {
    assert.ok(out.includes(s), `get-account lacks: ${s}`);
  }
  const ordinary = renderAccount({ ...ENTERPRISE, enterprise: null });
  assert.ok(!ordinary.includes('Access tab'), 'an ordinary account hears nothing about app passwords');
});

test('accessLine names the three modes and nothing for an ordinary project', () => {
  for (const [mode, want] of MODES) {
    const l = accessLine({ enterprise_access: { mode, password_set: mode !== 'sso' } });
    assert.ok(l.startsWith(want), `${mode}: ${l}`);
    if (mode !== 'sso') assert.ok(l.includes('dashboard') && l.includes('MCP cannot set or read'), l);
  }
  assert.ok(accessLine({ enterprise_access: { mode: 'password', password_set: true } }).includes('X-Sota-Access-Method: password'));
  assert.equal(accessLine({ enterprise_access: { mode: 'sso', password_set: false } }), 'Access: company sign-in');
  assert.equal(accessLine({}), '');
  assert.equal(accessLine(undefined), '');
  assert.equal(accessLine({ enterprise_access: null }), '');
  // An unknown mode from a newer API is shown as it is, never guessed.
  assert.equal(accessLine({ enterprise_access: { mode: 'something_new', password_set: false } }), 'Access: something_new');
});

test('get-status prints the access mode of each Enterprise mode and nothing for an ordinary project', async () => {
  for (const [mode, want] of MODES) {
    const { client, close } = await connect((s) => registerStatusTool(s, fakeSota(project({ mode, password_set: mode !== 'sso' }))));
    try {
      const out = text(await client.callTool({ name: 'get-status', arguments: { project_id: 'p1' } }));
      assert.ok(out.split('\n').some((l) => l.startsWith(want) && (mode !== 'sso' || l === want)), `${mode}: ${out}`);
    } finally {
      await close();
    }
  }
  const { client, close } = await connect((s) => registerStatusTool(s, fakeSota(project())));
  try {
    const out = text(await client.callTool({ name: 'get-status', arguments: { project_id: 'p1' } }));
    assert.ok(!out.includes('Access:'), out);
    assert.ok(out.includes('Status: running'), out);
  } finally {
    await close();
  }
});

test('get-status: a slow, failing or missing project read never holds or breaks the result', async () => {
  const never = () => new Promise(() => {});
  for (const getProject of [never, async () => { throw new Error('HTTP 500'); }, undefined]) {
    const sota = { ...fakeSota(project({ mode: 'password', password_set: true })), getProject };
    if (!getProject) delete sota.getProject;
    const { client, close } = await connect((s) => registerStatusTool(s, sota, { lookupTimeoutMs: 50 }));
    try {
      const t0 = Date.now();
      const r = await client.callTool({ name: 'get-status', arguments: { project_id: 'p1' } });
      assert.ok(Date.now() - t0 < 2000);
      assert.notEqual(r.isError, true);
      assert.ok(!text(r).includes('Access:'));
    } finally {
      await close();
    }
  }
});

test('deploy names the access mode of an Enterprise app after the upload', async () => {
  const sota = fakeSota(project({ mode: 'password', password_set: true }));
  const { client, close } = await connect((s) => registerDeployTool(s, sota, { hosted: true, readAccount: async () => ENTERPRISE }));
  try {
    const out = text(await client.callTool({ name: 'deploy', arguments: { project_id: 'p1', files: { 'server.js': 'x' } } }));
    assert.ok(out.includes('Access: password'), out);
  } finally {
    await close();
  }
});

// The docs pages state the rule word for word (skipped in the public mirror,
// which has no web/ directory).
const DOCS_DIR = new URL('../../web/src/app/docs/enterprise/', import.meta.url);
test('identity, build-with-ai and app-password pages state the rule', { skip: !existsSync(DOCS_DIR) && 'no web/ checkout' }, () => {
  assert.equal(guide.PASSWORD_VISITOR_RULE, RULE);
  for (const page of ['app-identity', 'build-with-ai', 'app-password']) {
    const body = readFileSync(new URL(`${page}/page.mdx`, DOCS_DIR), 'utf8');
    assert.ok(body.includes(RULE), `${page} lacks the rule`);
  }
  const pw = readFileSync(new URL('app-password/page.mdx', DOCS_DIR), 'utf8');
  for (const s of ['openGraph', '/.sota/access/logout', '8 hours', '1 hour without activity',
    'noindex', '15 minutes', 'One shared password per app', 'Not a replacement for the company sign-in']) {
    assert.ok(pw.includes(s), `app-password page lacks: ${s}`);
  }
  // Live on sota since 2026-12-04: the page carries no rollout status line.
  assert.ok(!pw.includes('being rolled out'), 'app-password page still says it is being rolled out');
});

/** Every property name of a JSON schema, nested ones included. */
function propertyNames(schema, out = []) {
  if (!schema || typeof schema !== 'object') return out;
  for (const [k, v] of Object.entries(schema.properties ?? {})) {
    out.push(k);
    propertyNames(v, out);
  }
  for (const key of ['items', 'additionalProperties']) propertyNames(schema[key], out);
  for (const key of ['anyOf', 'oneOf', 'allOf']) for (const s of schema[key] ?? []) propertyNames(s, out);
  return out;
}

function checkNoPasswordField(tools, where) {
  assert.ok(tools.length > 10, `${where}: expected the full tool list`);
  for (const t of tools) {
    assert.ok(!/password/i.test(t.name), `${where}: tool ${t.name} names a password`);
    for (const name of propertyNames(t.inputSchema)) {
      assert.ok(!/password/i.test(name), `${where}: ${t.name} has an input field "${name}"`);
    }
  }
}

test('hosted server: no tool takes a password', async () => {
  const KEY = 'sota_' + '0'.repeat(40);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${KEY}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    assert.equal(res.status, 200);
    const body = await res.text();
    const data = body.split('\n').find((l) => l.startsWith('data: '));
    const { result } = JSON.parse(data ? data.slice(6) : body);
    checkNoPasswordField(result.tools, 'hosted');
  } finally {
    await new Promise((r) => server.close(r));
  }
});

test('stdio server: no tool takes a password', async () => {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [fileURLToPath(new URL('../dist/index.js', import.meta.url))],
    env: { ...process.env, SOTA_API_KEY: 'sota_' + '0'.repeat(40), SOTA_API_URL: 'http://127.0.0.1:9' },
    stderr: 'ignore',
  });
  const client = new Client({ name: 'app-access-test', version: '0' });
  await client.connect(transport);
  try {
    const { tools } = await client.listTools();
    checkNoPasswordField(tools, 'stdio');
  } finally {
    await client.close();
  }
});
