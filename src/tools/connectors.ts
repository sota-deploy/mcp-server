import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { type ConnectorsReader, connectorsBlock } from '../lib/connectors.js';
import { DOCS } from '../lib/guide.js';

/** get-connectors output for one status read (null: the API has connectors off). */
export function renderConnectors(status: Awaited<ReturnType<ConnectorsReader>>): string {
  if (status === null) {
    return `Connectors are not switched on for this sota API yet (they are being rolled out). Until they are, /.sota/claude.js does not exist on the apps, so window.claude stays undefined as on any page outside claude.ai: keep the artifact's behaviour without connectors, and tell the human. Details: ${DOCS.connectors}`;
  }
  if (!status.enabled) {
    return 'This app belongs to an account that is not sota Enterprise. Connectors (/.sota/claude.js, sota.connectors.json) exist only on sota Enterprise apps.';
  }
  const block = connectorsBlock(status);
  if (!block) {
    return 'This app asks for no connector (no deploy carried a sota.connectors.json) and none is allowed for it. To use connectors, write sota.connectors.json at the project root and deploy again (see get-account).';
  }
  return block;
}

/**
 * get-connectors (Phase 109-11): an app's connector status on its own, for
 * an assistant that checks again after the owner allowed something.
 */
export function registerConnectorsTool(server: McpServer, read: ConnectorsReader) {
  server.registerTool(
    'get-connectors',
    {
      title: 'Show connector status of an app',
      description:
        'sota Enterprise only (connectors are being rolled out): what an app\'s sota.connectors.json asks for (as checked by sota at the last deploy that carried the file, with any problems found in it), which connectors and tools the owner allowed for this app, and under "Still to do (tell the human)" the steps only the account owner or an admin can take in the dashboard (register a connector, allow it for the app, tick tools that can change data). The file asks; it never grants anything, and MCP cannot allow connectors. Read-only.',
      inputSchema: {
        project_id: z.string().describe('Project ID (UUID). Use list-projects to find the ID'),
      },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ project_id }) => {
      try {
        return { content: [{ type: 'text' as const, text: renderConnectors(await read(project_id)) }] };
      } catch (error) {
        return {
          content: [{ type: 'text' as const, text: `Failed to read the connector status: ${error instanceof Error ? error.message : String(error)}` }],
          isError: true,
        };
      }
    },
  );
}
