import { createHash, randomBytes } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { supabase } from './supabase.js';
import { config } from './config.js';

const sha256hex = (s: string) => createHash('sha256').update(s).digest('hex');
const randomToken = (prefix: string) => `${prefix}${randomBytes(32).toString('hex')}`;

function json(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

function readFormBody(req: IncomingMessage): Promise<URLSearchParams> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(new URLSearchParams(Buffer.concat(chunks).toString('utf8'))));
    req.on('error', reject);
  });
}

const baseUrl = () => (process.env.PUBLIC_BASE_URL ?? `http://localhost:${config.port}`).replace(/\/$/, '');

// ---------------------------------------------------------------------------
// Discovery metadata (RFC 8414 + MCP protected-resource spec)
// ---------------------------------------------------------------------------

export function oauthMetadata(res: ServerResponse) {
  const base = baseUrl();
  json(res, 200, {
    issuer: base,
    authorization_endpoint: `${base}/oauth/authorize`,
    token_endpoint: `${base}/oauth/token`,
    registration_endpoint: `${base}/oauth/register`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'], // public clients + PKCE
  });
}

export function protectedResourceMetadata(res: ServerResponse) {
  const base = baseUrl();
  json(res, 200, {
    resource: `${base}/mcp`,
    authorization_servers: [base],
    bearer_methods_supported: ['header'],
  });
}

// ---------------------------------------------------------------------------
// Dynamic client registration (RFC 7591)
// ---------------------------------------------------------------------------

export async function registerClient(req: IncomingMessage, res: ServerResponse) {
  let body: any;
  try {
    body = JSON.parse(await new Promise<string>((ok, bad) => {
      const c: Buffer[] = [];
      req.on('data', (d) => c.push(d));
      req.on('end', () => ok(Buffer.concat(c).toString('utf8')));
      req.on('error', bad);
    }));
  } catch {
    return json(res, 400, { error: 'invalid_client_metadata' });
  }

  const redirectUris = body?.redirect_uris;
  if (!Array.isArray(redirectUris) || redirectUris.length === 0) {
    return json(res, 400, { error: 'invalid_client_metadata', error_description: 'redirect_uris required' });
  }

  const { data, error } = await supabase.rpc('register_oauth_client', {
    p_name: body.client_name ?? 'MCP Client',
    p_redirect_uris: redirectUris,
  });
  if (error) return json(res, 400, { error: 'invalid_client_metadata', error_description: error.message });

  json(res, 201, {
    client_id: data,
    client_name: body.client_name ?? 'MCP Client',
    redirect_uris: redirectUris,
    token_endpoint_auth_method: 'none',
    grant_types: ['authorization_code'],
    response_types: ['code'],
  });
}

// ---------------------------------------------------------------------------
// Authorization endpoint — serves the consent page
// ---------------------------------------------------------------------------

export async function authorize(req: IncomingMessage, res: ServerResponse, url: URL) {
  const q = url.searchParams;
  const clientId = q.get('client_id') ?? '';
  const redirectUri = q.get('redirect_uri') ?? '';
  const codeChallenge = q.get('code_challenge') ?? '';
  const challengeMethod = q.get('code_challenge_method') ?? 'S256';
  const state = q.get('state') ?? '';
  const scope = q.get('scope') ?? 'read write';

  if (q.get('response_type') !== 'code') {
    return json(res, 400, { error: 'unsupported_response_type' });
  }
  if (challengeMethod !== 'S256' || !codeChallenge) {
    return json(res, 400, { error: 'invalid_request', error_description: 'PKCE S256 code_challenge required' });
  }

  const { data: clients, error } = await supabase.rpc('get_oauth_client', { p_client_id: clientId });
  const client = clients?.[0] as { client_name: string; redirect_uris: string[] } | undefined;
  if (error || !client) return json(res, 400, { error: 'invalid_client' });
  if (!client.redirect_uris.includes(redirectUri)) {
    return json(res, 400, { error: 'invalid_request', error_description: 'redirect_uri mismatch' });
  }

  const scopes = scope.split(/\s+/).filter((s) => ['read', 'write'].includes(s));
  const wantsWrite = scopes.includes('write');

  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end(consentPage({
    supabaseUrl: process.env.SUPABASE_URL ?? '',
    supabaseAnonKey: process.env.SUPABASE_ANON_KEY ?? '',
    clientName: client.client_name,
    clientId,
    redirectUri,
    codeChallenge,
    state,
    scopes: scopes.length ? scopes : ['read', 'write'],
    wantsWrite,
  }));
}

// ---------------------------------------------------------------------------
// Token endpoint — exchanges code for an rbk_ API token
// ---------------------------------------------------------------------------

export async function tokenEndpoint(req: IncomingMessage, res: ServerResponse) {
  if (req.method !== 'POST') return json(res, 405, { error: 'method_not_allowed' });
  const form = await readFormBody(req);

  if (form.get('grant_type') !== 'authorization_code') {
    return json(res, 400, { error: 'unsupported_grant_type' });
  }

  const code = form.get('code') ?? '';
  const verifier = form.get('code_verifier') ?? '';
  const clientId = form.get('client_id') ?? '';
  if (!code || !verifier || !clientId) {
    return json(res, 400, { error: 'invalid_request' });
  }

  const { data, error } = await supabase.rpc('consume_oauth_code', {
    p_code: code,
    p_code_verifier: verifier,
  });
  if (error) return json(res, 400, { error: 'invalid_grant', error_description: error.message });

  const grant = (data as any[])[0];
  if (!grant || grant.client_id !== clientId) {
    return json(res, 400, { error: 'invalid_grant', error_description: 'client mismatch' });
  }

  // Mint a normal rbk_ token — /mcp auth already understands these.
  const accessToken = randomToken('rbk_');
  const { error: insErr } = await supabase.from('api_tokens').insert({
    seller_id: grant.seller_id,
    name: `oauth:${clientId}`,
    token_hash: sha256hex(accessToken),
    scopes: grant.scopes,
  });
  if (insErr) return json(res, 500, { error: 'server_error' });

  json(res, 200, {
    access_token: accessToken,
    token_type: 'Bearer',
    scope: (grant.scopes as string[]).join(' '),
  });
}

// ---------------------------------------------------------------------------
// Consent page (self-contained HTML + Supabase JS via CDN)
// ---------------------------------------------------------------------------

interface ConsentParams {
  supabaseUrl: string;
  supabaseAnonKey: string;
  clientName: string;
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  state: string;
  scopes: string[];
  wantsWrite: boolean;
}

function consentPage(p: ConsentParams): string {
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
  return `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Authorize ${esc(p.clientName)}</title>
<style>
  body{font-family:system-ui,sans-serif;background:#0b0b10;color:#eee;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0}
  .card{background:#15151d;border:1px solid #2a2a38;border-radius:12px;padding:32px;max-width:420px;width:90%}
  h1{font-size:20px;margin:0 0 8px} p{color:#999;font-size:14px;line-height:1.5}
  label{display:block;font-size:13px;color:#aaa;margin:14px 0 4px}
  input{width:100%;box-sizing:border-box;padding:10px;border-radius:8px;border:1px solid #333;background:#0d0d13;color:#eee}
  button{width:100%;margin-top:18px;padding:11px;border:0;border-radius:8px;background:#6d5efc;color:#fff;font-weight:600;cursor:pointer}
  button:disabled{opacity:.5;cursor:default}
  .err{color:#ff7b72;font-size:13px;margin-top:10px;min-height:16px}
  .ok{color:#7ee787;font-size:13px;margin-top:10px}
  .hidden{display:none}
  code{background:#0d0d13;padding:2px 6px;border-radius:4px;font-size:12px}
</style></head><body>
<div class="card">
  <h1>Connect ${esc(p.clientName)}</h1>
  <p><strong>${esc(p.clientName)}</strong> wants to manage your Rakebig seller account via MCP.</p>
  <p>Requested scopes: <code>${p.scopes.join(' ')}</code>${p.wantsWrite ? ' — includes <strong>write</strong> access (create/update gigs, services, listings, orders).' : '.'}</p>

  <div id="login">
    <label>Email</label><input id="email" type="email" autocomplete="username">
    <label>Password</label><input id="password" type="password" autocomplete="current-password">
    <button id="btn-login">Log in to authorize</button>
    <div class="err" id="login-err"></div>
  </div>

  <div id="consent" class="hidden">
    <p class="ok" id="who"></p>
    <button id="btn-approve">Authorize</button>
    <button id="btn-deny" style="background:#333">Deny</button>
    <div class="err" id="consent-err"></div>
  </div>
</div>
<script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2"></script>
<script>
const P = ${JSON.stringify({ ...p, supabaseUrl: p.supabaseUrl, supabaseAnonKey: p.supabaseAnonKey })};
const sb = supabase.createClient(P.supabaseUrl, P.supabaseAnonKey);
const $ = id => document.getElementById(id);
const sha256hex = async s => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map(b=>b.toString(16).padStart(2,'0')).join('');

$('btn-login').onclick = async () => {
  $('btn-login').disabled = true; $('login-err').textContent = '';
  const { data, error } = await sb.auth.signInWithPassword({ email: $('email').value, password: $('password').value });
  $('btn-login').disabled = false;
  if (error) { $('login-err').textContent = error.message; return; }
  const { data: prof } = await sb.from('profiles').select('display_name, username').eq('id', data.user.id).single();
  $('who').textContent = 'Logged in as ' + ((prof && (prof.display_name || prof.username)) || data.user.email);
  $('login').classList.add('hidden'); $('consent').classList.remove('hidden');
};

$('btn-deny').onclick = () => { location.href = P.redirectUri + '?error=access_denied' + (P.state ? '&state=' + encodeURIComponent(P.state) : ''); };

$('btn-approve').onclick = async () => {
  $('btn-approve').disabled = true; $('consent-err').textContent = '';
  try {
    const code = 'mcp_code_' + [...crypto.getRandomValues(new Uint8Array(24))].map(b=>b.toString(16).padStart(2,'0')).join('');
    const { error } = await sb.rpc('create_oauth_code', {
      p_code_hash: await sha256hex(code),
      p_client_id: P.clientId,
      p_redirect_uri: P.redirectUri,
      p_code_challenge: P.codeChallenge,
      p_scopes: P.scopes,
    });
    if (error) throw new Error(error.message);
    const u = new URL(P.redirectUri);
    u.searchParams.set('code', code);
    if (P.state) u.searchParams.set('state', P.state);
    location.href = u.toString();
  } catch (e) { $('consent-err').textContent = e.message; $('btn-approve').disabled = false; }
};
<\/script></body></html>`;
}
