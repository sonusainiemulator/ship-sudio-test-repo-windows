import type { ServerResponse } from 'node:http';
import { config } from './config.js';

// Minimal seller dashboard: sign in with Supabase email/password, then
// generate/revoke rbk_ MCP tokens. Served by the MCP server itself.
export function dashboard(res: ServerResponse) {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end(`<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Rakebig Seller — MCP Tokens</title>
<style>
  *{box-sizing:border-box} body{font-family:system-ui,sans-serif;background:#0b0b10;color:#eee;margin:0;min-height:100vh}
  .wrap{max-width:720px;margin:0 auto;padding:40px 20px}
  h1{font-size:22px} h2{font-size:16px;color:#aaa;font-weight:600;margin:28px 0 12px}
  .card{background:#15151d;border:1px solid #2a2a38;border-radius:12px;padding:24px;margin-bottom:16px}
  label{display:block;font-size:13px;color:#aaa;margin:12px 0 4px}
  input,select{width:100%;padding:10px;border-radius:8px;border:1px solid #333;background:#0d0d13;color:#eee}
  button{padding:10px 16px;border:0;border-radius:8px;background:#6d5efc;color:#fff;font-weight:600;cursor:pointer;margin-top:14px}
  button.ghost{background:#26262f}
  button.danger{background:#5c2626}
  button:disabled{opacity:.5;cursor:default}
  table{width:100%;border-collapse:collapse;font-size:13px}
  td,th{text-align:left;padding:8px 6px;border-bottom:1px solid #22222c;color:#ccc}
  th{color:#888;font-weight:600}
  .err{color:#ff7b72;font-size:13px;margin-top:10px;min-height:16px}
  .ok{color:#7ee787;font-size:13px;word-break:break-all;margin-top:10px}
  code{background:#0d0d13;padding:2px 6px;border-radius:4px;font-size:12px}
  .hidden{display:none}
  .row{display:flex;gap:10px}.row>div{flex:1}
  .meta{font-size:12px;color:#777}
</style></head><body><div class="wrap">
<h1>Rakebig Seller Dashboard</h1>
<p class="meta">Manage your MCP access tokens. Endpoint: <code>${config.port ? '' : ''}POST /mcp</code> on this server.</p>

<div class="card" id="auth-card">
  <div class="row">
    <div><label>Email</label><input id="email" type="email"></div>
    <div><label>Password</label><input id="password" type="password"></div>
  </div>
  <button id="btn-login">Sign in</button>
  <button id="btn-signup" class="ghost">Create account</button>
  <div class="err" id="auth-err"></div>
</div>

<div id="app" class="hidden">
  <div class="card">
    <h2 style="margin-top:0">Connection</h2>
    <p class="meta">MCP endpoint: <code id="mcp-url"></code><br>
    Claude/Desktop config: <code>{"mcpServers":{"rakebig":{"url":"ENDPOINT","headers":{"Authorization":"Bearer rbk_..."}}}}</code></p>
  </div>

  <div class="card">
    <h2 style="margin-top:0">API Tokens</h2>
    <div class="row">
      <div style="flex:2"><label>Token name</label><input id="tok-name" placeholder="e.g. Claude Desktop"></div>
      <div><label>Scopes</label>
        <select id="tok-scopes" multiple size="3">
          <option value="read" selected>read</option>
          <option value="write" selected>write</option>
        </select></div>
      <div><label>Expires (days, blank = never)</label><input id="tok-days" type="number" min="1"></div>
    </div>
    <button id="btn-create">Generate token</button>
    <div class="ok hidden" id="new-token"></div>
    <div class="err" id="tok-err"></div>
  </div>

  <div class="card">
    <h2 style="margin-top:0">Your tokens</h2>
    <table><thead><tr><th>Name</th><th>Scopes</th><th>Last used</th><th>Expires</th><th></th></tr></thead>
    <tbody id="tok-rows"></tbody></table>
    <div class="err" id="list-err"></div>
  </div>

  <button id="btn-logout" class="ghost">Sign out</button>
</div>
</div>
<script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2"></script>
<script>
const SUPABASE_URL = ${JSON.stringify(process.env.SUPABASE_URL ?? '')};
const SUPABASE_ANON = ${JSON.stringify(process.env.SUPABASE_ANON_KEY ?? '')};
const sb = supabase.createClient(SUPABASE_URL, SUPABASE_ANON);
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));

async function refresh() {
  const { data, error } = await sb.from('my_api_tokens').select('*').order('created_at', { ascending: false });
  if (error) { $('list-err').textContent = error.message; return; }
  $('tok-rows').innerHTML = (data || []).map(t => \`<tr>
    <td>\${esc(t.name)}</td><td>\${esc((t.scopes||[]).join(', '))}</td>
    <td>\${t.last_used_at ? new Date(t.last_used_at).toLocaleString() : 'never'}</td>
    <td>\${t.expires_at ? new Date(t.expires_at).toLocaleDateString() : 'never'}</td>
    <td>\${t.revoked_at ? '<span class="meta">revoked</span>' : \`<button class="danger" data-id="\${t.id}">Revoke</button>\`}</td>
  </tr>\`).join('') || '<tr><td colspan="5" class="meta">No tokens yet</td></tr>';
  document.querySelectorAll('button[data-id]').forEach(b => b.onclick = async () => {
    await sb.rpc('revoke_api_token', { p_token_id: b.dataset.id }); refresh();
  });
}

async function showApp() {
  $('auth-card').classList.add('hidden'); $('app').classList.remove('hidden');
  $('mcp-url').textContent = location.origin + '/mcp';
  refresh();
}
sb.auth.getSession().then(({ data }) => { if (data.session) showApp(); });
sb.auth.onAuthStateChange((_, s) => { if (!s) { $('app').classList.add('hidden'); $('auth-card').classList.remove('hidden'); } });

$('btn-login').onclick = async () => {
  $('auth-err').textContent = '';
  const { error } = await sb.auth.signInWithPassword({ email: $('email').value, password: $('password').value });
  if (error) $('auth-err').textContent = error.message;
};
$('btn-signup').onclick = async () => {
  $('auth-err').textContent = '';
  const { error } = await sb.auth.signUp({ email: $('email').value, password: $('password').value });
  if (error) $('auth-err').textContent = error.message;
  else $('auth-err').textContent = 'Check your email to confirm, then sign in.';
};
$('btn-logout').onclick = () => sb.auth.signOut();

$('btn-create').onclick = async () => {
  $('tok-err').textContent = ''; $('new-token').classList.add('hidden');
  const name = $('tok-name').value.trim() || 'token';
  const scopes = [...$('tok-scopes').selectedOptions].map(o => o.value);
  const days = parseInt($('tok-days').value) || null;
  const { data, error } = await sb.rpc('create_api_token', { p_name: name, p_scopes: scopes, p_expires_in_days: days });
  if (error) { $('tok-err').textContent = error.message; return; }
  $('new-token').textContent = 'Token (shown once — copy it now): ' + data;
  $('new-token').classList.remove('hidden');
  $('tok-name').value = ''; refresh();
};
</script></body></html>`);
}
