import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Account, AccountReader } from '../lib/account.js';
import { tryReadAccount } from '../lib/account.js';
import { accountModelsSection } from '../lib/models.js';
import {
  BUILD_CONTRACT,
  CONNECTOR_CONTRACT,
  DOCS,
  ENTERPRISE_ACCESS_STEPS,
  ENTERPRISE_CONTRACT,
  MODEL_RULES,
  NETWORK_FACTS,
  bullets,
  enterpriseChecklist,
  numbered,
} from '../lib/guide.js';

const SIGN_IN_STATE_TEXT: Record<string, string> = {
  verified: 'verified (people can sign in)',
  saved_untested: 'saved but not tested yet: the owner must run "Test sign-in" in the dashboard before anyone can sign in',
  not_set_up: 'not set up: nobody can sign in until the owner sets it up in the dashboard',
  unknown: 'unknown (could not be read right now)',
};

function mb(bytes: number): string {
  return `${Math.round(bytes / 1024 / 1024)} MB`;
}

/** The Enterprise next steps for the human, with this account's links. */
export function enterpriseNextSteps(account: Account, appUrl?: string): string {
  const ent = account.enterprise;
  if (!ent) return '';
  const lines = [
    'Next steps for the human (sota Enterprise):',
    numbered(ENTERPRISE_ACCESS_STEPS),
    `App URL: ${appUrl ?? `https://${ent.app_host_pattern}`}`,
    `Users & access: ${ent.users_and_access_url}`,
  ];
  if (ent.sign_in_state !== 'verified') {
    lines.push(
      `Sign-in connection: ${SIGN_IN_STATE_TEXT[ent.sign_in_state] ?? ent.sign_in_state} (${ent.sign_in_setup_url}).`,
    );
  }
  return lines.join('\n');
}

/** get-account output. */
export function renderAccount(account: Account | null): string {
  const parts: string[] = [];
  if (!account) {
    parts.push(
      'Account details are not available from this API version. Assume an ordinary account unless project URLs look like https://<app>.<label>.sota.io (then it is sota Enterprise).',
    );
  } else {
    const p = account.plan;
    const u = account.usage;
    parts.push(
      [
        '# Account',
        `Plan: ${p.name}`,
        `Projects: ${u ? `${u.projects} of ${p.max_projects}` : `max ${p.max_projects}`}; databases: ${u ? `${u.databases} of ${p.max_databases}` : `max ${p.max_databases}`}`,
        `Memory per app: ${p.max_memory_mb} MB; deploy upload: max ${mb(p.max_deploy_bytes)} (hosted connector: 200 files / 10 MB inline)`,
      ].join('\n'),
    );
    if (account.acting_for) {
      const a = account.acting_for;
      parts.push(
        [
          '# You work in another account',
          `You are ${a.role} of ${a.account_label ? `the "${a.account_label}" account` : 'another account'} (${a.project_scope === 'all' ? 'all its apps' : 'the apps shared with you'}). The limits above are that account's.`,
          'list-projects shows the apps you may work on. You can deploy, redeploy, roll back, read logs and source, set env vars and use the database of those apps.',
          a.role === 'admin'
            ? 'As admin you can also create new apps there (create-project; the app belongs to the account and counts against its app limit). You cannot delete apps, delete databases or change domains: ask the account owner.'
            : 'You cannot create or delete apps there, delete databases or change domains: ask an admin or the account owner.',
          ...(account.team_key_expires_at
            ? [`This team key expires on ${account.team_key_expires_at.slice(0, 10)}; the person creates a new one in the sota dashboard under Team keys.`]
            : []),
          a.role === 'admin'
            ? 'As admin you also manage Users & access and developers, in the dashboard only.'
            : 'Who may open the apps (Users & access) is managed by the owner or an admin in the dashboard.',
        ].join('\n'),
      );
    } else if ((account.memberships?.length ?? 0) > 1) {
      parts.push(
        `# Accounts you work in\n${account.memberships!.map((m) => `- ${m.account_label || m.account_user_id}: ${m.role}`).join('\n')}\nlist-projects shows the shared apps of each.${
          account.create_accounts && account.create_accounts.length > 1
            ? ` create-project needs account (one of: ${account.create_accounts.join(', ')}; "own" is your own account).`
            : ''
        }`,
      );
    }
    const ent = account.enterprise;
    if (ent) {
      parts.push(
        [
          '# sota Enterprise account',
          `Company label: ${ent.customer_label}`,
          `App URLs: https://${ent.app_host_pattern} (a project named "app" gets the slug "${ent.customer_label}-app")`,
          `Apps: ${ent.apps_used ?? 'unknown'} of ${ent.app_limit}, all on the company's own server (status: ${ent.server_status || 'unknown'})`,
          ent.outgoing_ipv4
            ? `Outgoing IP: ${ent.outgoing_ipv4} (every outgoing connection of the apps comes from this address; a company firewall allows it to let apps reach internal systems)`
            : ent.outgoing_ipv4 === undefined
              ? 'Outgoing IP: not available from this API version (the owner sees it on the Enterprise page of the dashboard)'
              : 'Outgoing IP: unknown right now (the server has no public IPv4 on record); ask the sota team before planning a firewall rule',
          `Sign-in connection (Microsoft 365): ${SIGN_IN_STATE_TEXT[ent.sign_in_state] ?? ent.sign_in_state}`,
          `Users & access (owner, dashboard only): ${ent.users_and_access_url}`,
          'Password per app: instead of the company sign-in, the owner or an admin can protect an app with one shared password in the sota dashboard (the app\'s Access tab), for example to show it before the sign-in connection is set up. get-status names an app\'s access mode. MCP cannot set or read the password: never ask for it in the chat.',
        ].join('\n'),
      );
    } else {
      parts.push('# Not an Enterprise account\nApps are public at https://<slug>.sota.io; build your own login if the app needs one.');
    }
    // Phase 110-06: only when the account answer says models_enabled.
    const models = accountModelsSection(account);
    if (models) parts.push(models);
  }
  parts.push(`# Build contract (every app)\n${bullets(BUILD_CONTRACT)}`);
  if (!account || account.enterprise) {
    parts.push(`# Enterprise contract\n${bullets(ENTERPRISE_CONTRACT)}`);
    parts.push(`# After the deploy: who can open the app\n${numbered(ENTERPRISE_ACCESS_STEPS)}`);
  }
  parts.push(`# Network (outgoing, incoming, company systems)\n${bullets(NETWORK_FACTS)}`);
  if (account?.connectors_enabled === true) {
    parts.push(`# Artifacts with connectors (from claude.ai to a sota app)\n${bullets(CONNECTOR_CONTRACT)}`);
  } else if (account?.enterprise) {
    parts.push(
      '# Connectors\nNot switched on yet (sota is rolling them out). A claude.ai artifact that calls window.claude.use("mcp") cannot reach its connectors on sota yet: tell the human, and keep the artifact\'s behaviour without connectors.',
    );
  }
  const models = account?.models_enabled === true;
  if (models) {
    parts.push(`# Language models: rules (the company's own provider keys)\n${bullets(MODEL_RULES)}`);
  }
  parts.push(
    `Docs: ${DOCS.buildWithAi} · identity headers ${DOCS.identity} · network ${DOCS.network} · limits ${DOCS.limits}${account?.enterprise ? ` · password per app ${DOCS.appPassword}` : ''}${account?.connectors_enabled === true ? ` · connectors ${DOCS.connectors}` : ''}${models ? ` · models ${DOCS.models}` : ''}`,
  );
  return parts.join('\n\n');
}

export function registerAccountTool(server: McpServer, readAccount: AccountReader) {
  server.registerTool(
    'get-account',
    {
      title: 'Show account and limits',
      description:
        'Call this FIRST, before writing or deploying code. Returns the signed-in sota.io account: plan limits (projects, databases, memory per app, upload size), whether it is a sota Enterprise account (company label, app URL scheme https://<app>.<label>.sota.io, own server, sign-in connection status, the dashboard page where the owner grants access) and the build contract the app must follow: one container, PORT, health gate, database through PgBouncer, upload rules, and for Enterprise the identity headers, fail-closed rule, health-without-identity rule and what the human must do before anyone can open the app, plus the network facts (outgoing IP of the company server, ports, DNS, WebSockets, timeouts, reaching company systems), and, once connectors are switched on (connectors_enabled), how a claude.ai artifact that uses connectors becomes a sota app (/.sota/claude.js, sota.connectors.json), and, once model connections are switched on (models_enabled), the language model connections the company stored (provider, default model, the environment variable names every app gets; never a key) with the rules for using them. Read-only.',
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async () => {
      try {
        const account = await readAccount();
        return { content: [{ type: 'text' as const, text: renderAccount(account) }] };
      } catch (error) {
        return {
          content: [
            {
              type: 'text' as const,
              text: `Failed to read the account: ${error instanceof Error ? error.message : String(error)}\n\n${renderAccount(null)}`,
            },
          ],
          isError: true,
        };
      }
    },
  );
}

/**
 * Checklist prompt. With readAccount it adds the "from artifact to sota app"
 * rules when the account answer says connectors_enabled (best effort: a failed or slow
 * read gives the checklist without them).
 */
export function registerChecklistPrompt(server: McpServer, readAccount?: AccountReader) {
  server.registerPrompt(
    'enterprise-app-checklist',
    {
      title: 'Enterprise app checklist',
      description:
        'The rules an app must follow to deploy and behave correctly on sota.io, including sota Enterprise (company sign-in, identity headers, health without identity, who can open the app) and, once connectors are switched on, how a claude.ai artifact with connectors becomes a sota app, and, once model connections are switched on, how an app uses the company\'s own provider keys.',
    },
    async () => {
      const account = await tryReadAccount(readAccount);
      return {
        messages: [
          {
            role: 'user' as const,
            content: {
              type: 'text' as const,
              text: `${enterpriseChecklist({ connectors: account?.connectors_enabled === true, models: account?.models_enabled === true })}\n\nFollow this checklist for the app we build. Call get-account first to learn this account's label and limits.`,
            },
          },
        ],
      };
    },
  );
}
