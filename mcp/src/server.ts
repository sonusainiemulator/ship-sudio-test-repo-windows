import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { registerTools } from './tools.js';
import { supabase } from './supabase.js';
import type { SellerContext } from './auth.js';

export const SERVER_INFO = { name: 'rakebig-seller', version: '0.1.0' };

// Stateless mode: a fresh server+transport per request, scoped to the
// authenticated seller. Simplest correct fit for token auth (no sessions).
export async function handleMcpRequest(
  ctx: SellerContext,
  req: IncomingMessage,
  res: ServerResponse,
  parsedBody?: unknown,
) {
  const server = new McpServer(SERVER_INFO);
  registerTools(server, ctx, supabase);

  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  res.on('close', () => {
    transport.close().catch(() => {});
    server.close().catch(() => {});
  });

  await server.connect(transport);
  await transport.handleRequest(req, res, parsedBody);
}
