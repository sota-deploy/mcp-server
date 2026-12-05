/**
 * Phase 110-06 (LLM-A-13): the model connections of a sota Enterprise
 * account (the company's own provider keys, stored once per account and
 * delivered to every app as environment variables), as get-account,
 * get-status, deploy and get-env print them.
 *
 * Two sources, both without any key or value:
 * - GET /v1/account `models_enabled` and `models` (the account's connections
 *   and the variable names an app gets), read through lib/account.ts;
 * - GET /v1/projects/{projectID}/models (what one app gets, overridden names,
 *   in the running app or at the next deploy), read here directly like the
 *   connectors (lib/connectors.ts), so this server does not depend on an
 *   unpublished @sota-io/sdk; the SDK has the same call as
 *   SotaClient.getProjectModels() with the same types.
 */

import { LOOKUP_TIMEOUT_MS, settleWithin } from './account.js';

/** The variable names one connection is delivered under (never values). */
export interface ModelConnectionEnv {
  api_key: string;
  model: string;
  /** Only for an OpenAI-compatible endpoint. */
  base_url?: string;
}

/** One connection in GET /v1/account `models`. */
export interface AccountModelConnection {
  /** anthropic | openai | mistral | openai_compatible */
  provider: string;
  default_model: string;
  /** untested | verified | failed */
  test_status: string;
  env: ModelConnectionEnv;
}

/** GET /v1/account `models`. */
export interface AccountModels {
  connections: AccountModelConnection[];
  /** The dashboard page where the owner or an admin adds a connection. */
  page_url: string;
}

export interface ProjectModelVariable {
  name: string;
  /** api_key | model | base_url | catalog */
  role: string;
  /** account (sota sets it) | app (the app's own variable wins) */
  source: string;
  in_running: boolean;
}

export interface ProjectModelConnection {
  connection_id: string;
  provider: string;
  default_model: string;
  test_status: string;
  /** on | off | overridden | model_overridden */
  state: string;
  variables: ProjectModelVariable[];
}

/** GET /v1/projects/{projectID}/models. */
export interface ProjectModels {
  /** false: the app's account is not sota Enterprise (nothing else is set). */
  enabled: boolean;
  manage_url?: string;
  connections?: ProjectModelConnection[];
  catalog_variable?: ProjectModelVariable | null;
  redeploy_needed?: boolean;
  reasons?: string[];
}

/**
 * Reads what one app gets from the account. null: the API has no such route
 * (model connections switched off, or an older API), which is not an error.
 */
export type ModelsReader = (projectId: string) => Promise<ProjectModels | null>;

export class ModelsReadError extends Error {}

export function modelsReader(
  baseUrl: string,
  apiKey: string,
  fetchImpl: typeof fetch = fetch,
  timeoutMs: number = LOOKUP_TIMEOUT_MS,
): ModelsReader {
  const base = baseUrl.replace(/\/+$/, '');
  return async (projectId: string) => {
    const res = await fetchImpl(`${base}/v1/projects/${encodeURIComponent(projectId)}/models`, {
      headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      let detail = '';
      let code = '';
      try {
        const body = (await res.json()) as { error?: { message?: string; code?: string } };
        detail = body?.error?.message ?? '';
        code = body?.error?.code ?? '';
      } catch {
        // no JSON body
      }
      // The route is mounted only with MODELS_ENABLED: without it the router
      // answers a plain 404 (no JSON error).
      if ((res.status === 404 && !code) || res.status === 405) return null;
      throw new ModelsReadError(`GET /v1/projects/{id}/models failed (HTTP ${res.status})${detail ? `: ${detail}` : ''}`);
    }
    const body = (await res.json()) as { data?: ProjectModels };
    return body.data ?? null;
  };
}

/**
 * Best-effort read for tool results: never throws, gives up after timeoutMs.
 * undefined when there is no reader, it failed or it timed out.
 */
export async function tryReadModels(
  read: ModelsReader | undefined,
  projectId: string,
  timeoutMs: number = LOOKUP_TIMEOUT_MS,
): Promise<ProjectModels | null | undefined> {
  if (!read) return undefined;
  return settleWithin(read(projectId), timeoutMs);
}

/** Every name sota may set from a model connection (stage A), SOTA_MODELS last. */
export const ACCOUNT_MODEL_VARS: readonly string[] = [
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_MODEL',
  'OPENAI_API_KEY',
  'OPENAI_MODEL',
  'MISTRAL_API_KEY',
  'MISTRAL_MODEL',
  'OPENAI_COMPATIBLE_BASE_URL',
  'OPENAI_COMPATIBLE_API_KEY',
  'OPENAI_COMPATIBLE_MODEL',
  'SOTA_MODELS',
];

const PROVIDER_NAMES: Record<string, string> = {
  anthropic: 'Anthropic',
  openai: 'OpenAI',
  mistral: 'Mistral',
  openai_compatible: 'OpenAI-compatible',
};

/** The display name of a provider kind. */
export function providerName(provider: string): string {
  return PROVIDER_NAMES[provider] ?? oneLine(provider);
}

/**
 * One line of text from the API (a default model the owner typed): control,
 * format and separator characters become spaces, at most 200 characters.
 */
function oneLine(s: string): string {
  const flat = String(s ?? '').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ').trim();
  return flat.length > 200 ? `${flat.slice(0, 200)}…` : flat;
}

const TEST_STATE: Record<string, string> = {
  verified: 'key verified',
  failed: 'the last key test failed: the owner or an admin checks it on Enterprise → Models',
  untested: 'key not tested yet',
};

function envNames(env: ModelConnectionEnv): string[] {
  return [env.base_url, env.api_key, env.model].filter((n): n is string => typeof n === 'string' && n.length > 0);
}

/**
 * The get-account section, or '' when the account answer does not say
 * models_enabled (switch off, ordinary account, older API).
 *
 *   # Language models (from the account)
 *   - Anthropic, default model <id> (key verified): ANTHROPIC_API_KEY, ANTHROPIC_MODEL
 *   ...
 */
export function accountModelsSection(
  account: { models_enabled?: boolean; models?: AccountModels; enterprise?: unknown } | null | undefined,
): string {
  if (!account || account.models_enabled !== true) return '';
  const m = account.models;
  const head = '# Language models (from the account)';
  if (!m && !account.enterprise) {
    // A member of several accounts, one of them Enterprise (review 4).
    return `${head}\nYou work in more than one account, and model connections belong to each account. get-status of an app names the variables that app gets from its account; when it lists a connection, never ask the user for a provider key.`;
  }
  if (!m) {
    return `${head}\nThe account's model connections could not be read right now: call get-account again before you ask anyone for a provider key.`;
  }
  const page = oneLine(m.page_url ?? '');
  const conns = m.connections ?? [];
  if (conns.length === 0) {
    return `${head}\nNo model connection yet. An app that needs a language model gets no provider key from sota until the owner or an admin adds one on Enterprise → Models${page ? ` (${page})` : ''}: tell the human. MCP cannot add, read or change a model key; do not ask the user to paste a key into the chat.`;
  }
  const lines = [
    head,
    'The owner or an admin stored these provider keys once for the account. Every app of the account gets these environment variables at its next deploy or redeploy (unless a connection is switched off for that app or the app sets the same name itself), plus SOTA_MODELS (JSON with the connections, default models and variable names, never a key). Values are never shown. Never ask the user for these keys.',
  ];
  for (const c of conns) {
    lines.push(
      `- ${providerName(c.provider)}, default model ${oneLine(c.default_model)} (${TEST_STATE[c.test_status] ?? oneLine(c.test_status)}): ${envNames(c.env ?? { api_key: '', model: '' }).join(', ')}`,
    );
  }
  lines.push(
    `A provider the account has no connection for: the owner or an admin adds it on Enterprise → Models${page ? ` (${page})` : ''}. get-status names what one app gets.`,
  );
  return lines.join('\n');
}

const REASON_TEXT: Record<string, string> = {
  new: 'a connection is new for this app',
  changed: 'a key or model changed since the last deploy',
  removed: 'a connection was deleted and the running app still holds its key',
  switched_off: 'a connection was switched off for this app and the running app still holds its key',
  override_changed: "the app's own variables changed which names come from the account",
};

function where(vars: ProjectModelVariable[]): string {
  if (vars.length === 0) return '';
  if (vars.every((v) => v.in_running)) return ' (in the running app)';
  if (vars.every((v) => !v.in_running)) return ' (at the next deploy)';
  return ` (in the running app: ${vars.filter((v) => v.in_running).map((v) => v.name).join(', ')}; the rest at the next deploy)`;
}

/**
 * The Models block of get-status and deploy, or '' when there is nothing to
 * say (no answer, the route is off, or the account is not Enterprise).
 *
 *   Models (from the account; values are never shown):
 *     Anthropic, default model <id>: ANTHROPIC_API_KEY, ANTHROPIC_MODEL (in the running app)
 *     SOTA_MODELS (in the running app)
 *     Redeploy needed: yes (<reasons>): call redeploy
 */
export function modelsBlock(view: ProjectModels | null | undefined, opts: ModelsBlockOptions = {}): string {
  if (!view || view.enabled !== true) return '';
  const conns = view.connections ?? [];
  const manage = oneLine(view.manage_url ?? '');
  const redeploy = redeployLine(view, opts.deploymentStatus);
  if (conns.length === 0 && !view.catalog_variable) {
    // Review 1: a deleted last connection still leaves its key in the
    // running app; the redeploy line says so.
    return [
      `Models (from the account): no model connection${redeploy ? ' now' : ' yet'}; the owner or an admin adds one on Enterprise → Models${manage ? ` (${manage})` : ''}. Do not ask the user for a provider key; tell the human.`,
      ...(redeploy ? [redeploy] : []),
    ].join('\n');
  }
  const lines = ['Models (from the account; values are never shown):'];
  for (const c of conns) {
    const label = `${providerName(c.provider)}, default model ${oneLine(c.default_model)}`;
    const failed = c.test_status === 'failed' ? ' [last key test failed]' : '';
    if (c.state === 'off') {
      lines.push(`  ${label}: switched off for this app (the owner or an admin switches it on under Enterprise → Models)`);
      continue;
    }
    const vars = c.variables ?? [];
    const fromAccount = vars.filter((v) => v.source !== 'app');
    const own = vars.filter((v) => v.source === 'app').map((v) => v.name);
    const parts: string[] = [];
    if (fromAccount.length > 0) parts.push(`${fromAccount.map((v) => v.name).join(', ')}${where(fromAccount)}`);
    if (own.length > 0) parts.push(`overridden in this app: ${own.join(', ')}`);
    lines.push(`  ${label}${failed}: ${parts.join('; ')}`);
  }
  const cat = view.catalog_variable;
  if (cat) {
    lines.push(cat.source === 'app' ? `  ${cat.name}: the app sets its own` : `  ${cat.name}${where([cat])}`);
  }
  if (redeploy) lines.push(redeploy);
  return lines.join('\n');
}

export interface ModelsBlockOptions {
  /**
   * Status of the deployment the tool result is about (the newest one, or
   * the one deploy waited for). The view describes the running deployment:
   * "call redeploy" is said only when that deployment is running (review 2
   * and 3); while one is in progress or after a failed one the line says so
   * instead. Absent: as for running.
   */
  deploymentStatus?: string;
}

const IN_PROGRESS = new Set(['pending', 'building', 'built', 'deploying']);

/** The "Redeploy needed" line, or '' when the running app has the current values. */
function redeployLine(view: ProjectModels, status: string | undefined): string {
  const reasons = view.reasons ?? [];
  if (view.redeploy_needed !== true && reasons.length === 0) return '';
  const why = reasons.map((r) => REASON_TEXT[r] ?? oneLine(r)).join('; ');
  const yes = `  Redeploy needed: yes${why ? ` (${why})` : ''}`;
  if (status && IN_PROGRESS.has(status)) {
    return `${yes}: a deployment is in progress and gets the account's current values; do not redeploy now, check get-status when it has finished`;
  }
  if (status === 'failed') {
    return `${yes}: the last deployment failed, so the app still runs the previous one; fix the deploy first (a successful deploy also applies these values), or redeploy the running version if the human wants the new values without the new code`;
  }
  return `${yes}: call redeploy`;
}

/** What get-env lists for one app from the account (names only), or [] when nothing. */
export interface AccountEnvName {
  name: string;
  /** Display name of the connection, or 'SOTA_MODELS' for the catalogue. */
  connection: string;
  in_running: boolean;
}

/** The account variables an app gets (source account, connection not off). */
export function accountEnvNames(view: ProjectModels | null | undefined): AccountEnvName[] {
  if (!view || view.enabled !== true) return [];
  const out: AccountEnvName[] = [];
  for (const c of view.connections ?? []) {
    if (c.state === 'off') continue;
    for (const v of c.variables ?? []) {
      if (v.source === 'app') continue;
      out.push({ name: v.name, connection: `${providerName(c.provider)} connection`, in_running: v.in_running });
    }
  }
  const cat = view.catalog_variable;
  if (cat && cat.source !== 'app') out.push({ name: cat.name, connection: 'list of the connections', in_running: cat.in_running });
  return out;
}

/**
 * Review 5: an account name the app no longer gets but its running
 * container may still hold: from a connection switched off for the app (the
 * view says in_running) or from a deleted one (reason removed; the view no
 * longer lists it). The sentence for get-env, or undefined.
 */
export function heldFromAccountSentence(view: ProjectModels | null | undefined, name: string): string | undefined {
  if (!view || view.enabled !== true || !ACCOUNT_MODEL_VARS.includes(name)) return undefined;
  for (const c of view.connections ?? []) {
    if (c.state !== 'off') continue;
    if ((c.variables ?? []).some((v) => v.name === name && v.source !== 'app' && v.in_running)) {
      return `${name} is no longer set for this app by the account (its ${providerName(c.provider)} connection is switched off for this app), but the running app still holds the account's old value until a redeploy; sota never shows it. Redeploy to remove it from the app.`;
    }
  }
  if ((view.reasons ?? []).includes('removed')) {
    return `${name} is not set for this app by the account now, but a model connection was deleted and the running app may still hold its old value until a redeploy; sota never shows it. Redeploy to remove it from the app.`;
  }
  return undefined;
}

/** The app's own variables that override a name of an account connection: name → connection display name. */
export function overriddenNames(view: ProjectModels | null | undefined): Map<string, string> {
  const out = new Map<string, string>();
  if (!view || view.enabled !== true) return out;
  for (const c of view.connections ?? []) {
    if (c.state === 'off') continue;
    for (const v of c.variables ?? []) {
      if (v.source === 'app') out.set(v.name, `${providerName(c.provider)} connection`);
    }
  }
  return out;
}
