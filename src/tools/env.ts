import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { SotaClient } from '@sota-io/sdk';
import {
  ACCOUNT_MODEL_VARS,
  type ModelsReader,
  accountEnvNames,
  heldFromAccountSentence,
  overriddenNames,
  tryReadModels,
} from '../lib/models.js';

/** Variables sota sets itself for the managed database. */
export const MANAGED_ENV_KEYS: ReadonlySet<string> = new Set([
  'DATABASE_URL',
  'DATABASE_DIRECT_URL',
  'PGHOST',
  'PGPORT',
  'PGUSER',
  'PGPASSWORD',
  'PGDATABASE',
]);

/** Shortest value whose first characters are shown in a masked listing. */
export const MASK_PREFIX_MIN_LENGTH = 20;
export const MASK_PREFIX_CHARS = 4;

/**
 * A masked value: the first 4 characters (only for values of at least 20
 * characters, so a short secret is not half revealed, and never for the
 * managed database values, which hold the database password) and the length.
 */
export function maskValue(value: string | undefined | null, showPrefix = true): string {
  const v = value ?? '';
  if (v.length === 0) return '(empty)';
  const chars = [...v];
  const prefix = showPrefix && chars.length >= MASK_PREFIX_MIN_LENGTH ? chars.slice(0, MASK_PREFIX_CHARS).join('') : '';
  return `${prefix}… (${chars.length} chars)`;
}

/**
 * Which listed variables are managed by sota. current sota-api versions
 * marks them itself (`managed: true`, only while the database exists; the
 * field is left out when false). When no entry carries the flag (an older
 * API, or no managed variable at all) the known names count as managed,
 * which errs on the side of masking.
 */
export function managedKeys(envVars: ReadonlyArray<{ key: string; managed?: boolean }>): Set<string> {
  const flagged = envVars.filter((e) => e.managed === true).map((e) => e.key);
  if (flagged.length > 0) return new Set(flagged);
  return new Set(envVars.filter((e) => MANAGED_ENV_KEYS.has(e.key)).map((e) => e.key));
}

export interface EnvToolOptions {
  /**
   * Reads what the app gets from the account's model connections (sota
   * Enterprise, Phase 110-06): get-env then lists those names (never values)
   * and refuses to reveal one. Absent, a 404 (switch off) or a failed read:
   * get-env behaves as before.
   */
  getProjectModels?: ModelsReader;
  /** Bound of the models lookup (default 3 s). */
  lookupTimeoutMs?: number;
}

/** The get-env answer for a name that comes from the account's model connection. */
export function accountValueSentence(name: string, connection: string): string {
  return `${name} comes from the account's ${connection} (sota Enterprise model connections): sota sets it in the app at deploy and never shows its value, not through get-env, the API or the dashboard. The owner or an admin manages it on Enterprise → Models in the sota dashboard. The app reads it from its environment; nothing to set.`;
}

export function registerEnvTools(server: McpServer, client: SotaClient, options: EnvToolOptions = {}) {
  const readModels = (projectId: string) => tryReadModels(options.getProjectModels, projectId, options.lookupTimeoutMs);
  server.registerTool('set-env', {
    title: 'Set environment variables',
    description: 'Set an environment variable for a project. Variables are encrypted at rest (AES-256-GCM) and injected at container runtime. NOTE: DATABASE_URL, PGHOST, PGPORT, PGUSER, PGPASSWORD, and PGDATABASE are all auto-injected for the managed PostgreSQL database — you do NOT need to set any of them manually. The PORT variable is auto-managed: 8080 for auto-detected frameworks (Next.js, Node.js, Python), or auto-detected from the Dockerfile EXPOSE directive for custom Dockerfile builds. IMPORTANT: Changing env vars does NOT restart the app: call redeploy (same image, new env, no build) or deploy (new code) to apply them. Values set here are only available at runtime, never at build time: build-time values such as Next.js NEXT_PUBLIC_* belong in a committed file such as .env.production. On a sota Enterprise account do not set login or session secrets for your own sign-in: sota Access does the sign-in. Language model keys: when get-account lists model connections, sota already gives every app ANTHROPIC_API_KEY, OPENAI_API_KEY, MISTRAL_API_KEY or OPENAI_COMPATIBLE_* and the *_MODEL variables from the account; an app variable of the same name overrides the account\'s key, so do not set provider keys when the account has a connection.',
    inputSchema: {
      project_id: z.string().describe('Project ID (UUID)'),
      key: z.string().describe('Environment variable name (e.g., REDIS_URL, API_SECRET). Do NOT set DATABASE_URL — it is auto-managed'),
      value: z.string().describe('Environment variable value. Will be encrypted at rest'),
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  }, async ({ project_id, key, value }) => {
    try {
      await client.setEnvVar(project_id, { key, value });
      const override = ACCOUNT_MODEL_VARS.includes(key)
        ? ` Note: if the account has a model connection that sets ${key} (get-account lists them), this app variable now overrides the account's value in this app; delete it (ask the human) and redeploy to use the account's again.`
        : '';
      return {
        content: [
          {
            type: 'text' as const,
            text: `Environment variable ${key} set. The running app does not see it yet: call redeploy (project_id ${project_id}) to restart it with the new value, or deploy when you also changed code.${override}`,
          },
        ],
      };
    } catch (error) {
      return {
        content: [
          {
            type: 'text' as const,
            text: `Failed to set env var: ${error instanceof Error ? error.message : String(error)}`,
          },
        ],
        isError: true,
      };
    }
  });

  server.registerTool('get-env', {
    title: 'Show environment variables',
    description: 'List the environment variables of a project: names with masked values (the first 4 characters of values with at least 20 characters, and the length); variables sota manages for the database (DATABASE_URL, PG*) are marked "managed" and show only their length. PORT is set by sota at runtime and not listed. To see one value in clear, pass its key with reveal: true; a managed database value (it holds the database password) also needs include_managed: true. Values are often secrets (API keys, the database password): do not reveal them into the conversation unless the user asks for that value; to check that a variable is set, the masked listing is enough. The masking keeps secrets out of the conversation; it is not access control: whoever holds this connection or API key can read every value. On a sota Enterprise account with model connections, the variables the app gets from the account (provider keys and models) are listed by name under "From the account" and never revealed: sota does not return their values.',
    inputSchema: {
      project_id: z.string().describe('Project ID (UUID)'),
      key: z.string().optional().describe('Only this variable.'),
      reveal: z
        .boolean()
        .optional()
        .describe('With key: return that one value in clear. Only when the user asked for the value.'),
      include_managed: z
        .boolean()
        .optional()
        .describe('With reveal: also reveal a managed database value (DATABASE_URL, PG*). Only when the user explicitly asked for that value.'),
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async ({ project_id, key, reveal, include_managed }) => {
    if (reveal === true && !key) {
      return {
        content: [{ type: 'text' as const, text: 'reveal: true needs a single key: pass the name of the one variable to show in clear.' }],
        isError: true,
      };
    }
    try {
      // Read in parallel; a 404 (switch off), an ordinary account or a
      // failed read gives undefined/null and changes nothing below.
      const [envVars, models] = await Promise.all([client.listEnvVars(project_id), readModels(project_id)]);
      const fromAccount = accountEnvNames(models);
      const overrides = overriddenNames(models);
      if (key) {
        const ev = envVars.find((e) => e.key === key);
        if (!ev) {
          // A name the app gets from the account: never a value (Phase 110-06).
          const acc = fromAccount.find((a) => a.name === key);
          if (acc) {
            return { content: [{ type: 'text' as const, text: accountValueSentence(acc.name, acc.connection) }] };
          }
          const held = heldFromAccountSentence(models, key);
          if (held) {
            return { content: [{ type: 'text' as const, text: held }] };
          }
          return {
            content: [{ type: 'text' as const, text: `No environment variable ${key} on this project.` }],
            isError: true,
          };
        }
        const isManaged = managedKeys(envVars).has(ev.key);
        const managed = isManaged ? ' (managed)' : '';
        if (reveal === true && managed && include_managed !== true) {
          return {
            content: [
              {
                type: 'text' as const,
                text: `${ev.key} is managed by sota and holds database credentials: it is not revealed without include_managed: true. Reveal it only when the user explicitly asked for this value; the app gets it injected at runtime anyway. ${ev.key}=${maskValue(ev.value, false)} (managed)`,
              },
            ],
            isError: true,
          };
        }
        const value = reveal === true ? (ev.value ?? '') : maskValue(ev.value, !isManaged);
        return { content: [{ type: 'text' as const, text: `${ev.key}=${value}${managed}` }] };
      }
      const accountBlock =
        fromAccount.length > 0
          ? `\n\nFrom the account (values are never shown):\n${fromAccount
              .map((a) => `${a.name} (${a.connection}${a.in_running ? '' : '; not in the running app yet: redeploy'})`)
              .join('\n')}`
          : '';
      if (envVars.length === 0) {
        return { content: [{ type: 'text' as const, text: `No environment variables set.${accountBlock}` }] };
      }
      const managedSet = managedKeys(envVars);
      const lines = envVars.map((ev) => {
        const managed = managedSet.has(ev.key);
        const over = overrides.get(ev.key);
        return `${ev.key}=${maskValue(ev.value, !managed)}${managed ? ' (managed)' : ''}${over ? ` (overrides the account's ${over})` : ''}`;
      });
      return {
        content: [
          {
            type: 'text' as const,
            text: `Environment variables (values masked; get-env with key and reveal: true shows one value, only when the user asks):\n${lines.join('\n')}${accountBlock}`,
          },
        ],
      };
    } catch (error) {
      return {
        content: [
          {
            type: 'text' as const,
            text: `Failed to list env vars: ${error instanceof Error ? error.message : String(error)}`,
          },
        ],
        isError: true,
      };
    }
  });
}
