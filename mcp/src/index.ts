import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { config } from './config.js';
import { resolveToken } from './auth.js';
import { handleMcpRequest } from './server.js';
import {
  oauthMetadata, protectedResourceMetadata, registerClient,
  authorize, tokenEndpoint,
} from './oauth.js';
import { dashboard } from './dashboard.js';

function readBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      if (chunks.length === 0) return resolve(undefined);
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

function setCors(req: IncomingMessage, res: ServerResponse) {
  const origin = req.headers.origin;
  if (origin && config.allowedOrigins.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, Mcp-Session-Id, MCP-Protocol-Version');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Credentials', 'true');
  }
}

const server = createServer(async (req, res) => {
  setCors(req, res);

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  const url = new URL(req.url ?? '/', `http://${req.headers.host}`);

  // ---------- Public endpoints ----------
  if (url.pathname === '/health') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true, server: 'rakebig-seller-mcp' }));
    return;
  }

  if (url.pathname === '/.well-known/oauth-authorization-server') {
    oauthMetadata(res);
    return;
  }
  if (url.pathname === '/.well-known/oauth-protected-resource') {
    protectedResourceMetadata(res);
    return;
  }
  if (url.pathname === '/oauth/register' && req.method === 'POST') {
    await registerClient(req, res);
    return;
  }
  if (url.pathname === '/oauth/authorize' && req.method === 'GET') {
    await authorize(req, res, url);
    return;
  }
  if (url.pathname === '/oauth/token') {
    await tokenEndpoint(req, res);
    return;
  }
  if (url.pathname === '/dashboard' && req.method === 'GET') {
    dashboard(res);
    return;
  }

  if (url.pathname !== '/mcp') {
    res.writeHead(404);
    res.end('Not found');
    return;
  }

  // --- Auth: Bearer rbk_... token (personal token or OAuth-minted) ---
  const auth = req.headers.authorization ?? '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  const base = (process.env.PUBLIC_BASE_URL ?? `http://localhost:${config.port}`).replace(/\/$/, '');
  const challenge = `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource"`;

  if (!token) {
    res.writeHead(401, { 'content-type': 'application/json', 'www-authenticate': challenge });
    res.end(JSON.stringify({ error: 'Missing bearer token' }));
    return;
  }
  const ctx = await resolveToken(token);
  if (!ctx) {
    res.writeHead(401, { 'content-type': 'application/json', 'www-authenticate': challenge });
    res.end(JSON.stringify({ error: 'Invalid or expired token' }));
    return;
  }

  // --- MCP Streamable HTTP ---
  let body: unknown;
  try {
    body = await readBody(req);
  } catch {
    res.writeHead(400, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'Invalid JSON body' }));
    return;
  }

  try {
    await handleMcpRequest(ctx, req, res, body);
  } catch (e) {
    if (!res.headersSent) {
      res.writeHead(500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: e instanceof Error ? e.message : 'Internal error' }));
    }
  }
});

server.listen(config.port, () => {
  console.log(`rakebig-seller-mcp listening on http://localhost:${config.port}`);
  console.log(`  MCP endpoint:  /mcp`);
  console.log(`  Dashboard:     /dashboard`);
  console.log(`  OAuth:         /.well-known/oauth-authorization-server, /oauth/{register,authorize,token}`);
});
