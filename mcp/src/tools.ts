import type { SupabaseClient } from '@supabase/supabase-js';
import type { SellerContext } from './auth.js';
import { hasScope } from './auth.js';
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

type ToolResult = { content: { type: 'text'; text: string }[]; isError?: boolean };

const ok = (data: unknown): ToolResult => ({
  content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
});
const fail = (message: string): ToolResult => ({
  content: [{ type: 'text', text: message }],
  isError: true,
});

function slugify(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

const STATUS = z.enum(['draft', 'active', 'paused', 'archived']);
const ORDER_STATUS = z.enum([
  'pending', 'paid', 'in_progress', 'delivered', 'completed', 'cancelled', 'refunded',
]);

// ---------------------------------------------------------------------------
// Registration
// ---------------------------------------------------------------------------

type Handler = (args: any, ctx: SellerContext) => Promise<ToolResult>;

function register(
  server: McpServer,
  ctx: SellerContext,
  name: string,
  description: string,
  inputSchema: Record<string, z.ZodTypeAny>,
  requiredScope: 'read' | 'write',
  handler: Handler,
) {
  server.registerTool(
    name,
    {
      description,
      inputSchema: inputSchema as any,
    },
    async (args: any) => {
      if (!hasScope(ctx, requiredScope)) {
        return fail(`This token lacks the '${requiredScope}' scope.`);
      }
      try {
        return await handler(args ?? {}, ctx);
      } catch (e) {
        return fail(e instanceof Error ? e.message : String(e));
      }
    },
  );
}

export function registerTools(server: McpServer, ctx: SellerContext, db: SupabaseClient) {
  const sellerId = ctx.sellerId;

  // ---------------- Account ----------------

  register(server, ctx, 'get_profile', 'Get the seller profile for this account.', {}, 'read',
    async () => {
      const { data, error } = await db.from('profiles').select('*').eq('id', sellerId).single();
      return error ? fail(error.message) : ok(data);
    });

  register(server, ctx, 'get_account_summary',
    'Get counts and revenue totals across gigs, services, listings and orders.', {}, 'read',
    async () => {
      const [gigs, services, listings, orders] = await Promise.all([
        db.from('gigs').select('id', { count: 'exact', head: true }).eq('seller_id', sellerId),
        db.from('services').select('id', { count: 'exact', head: true }).eq('seller_id', sellerId),
        db.from('listings').select('id', { count: 'exact', head: true }).eq('seller_id', sellerId),
        db.from('orders').select('amount_cents, status').eq('seller_id', sellerId),
      ]);
      const all = orders.data ?? [];
      const revenue = all
        .filter((o) => ['paid', 'in_progress', 'delivered', 'completed'].includes(o.status))
        .reduce((s, o) => s + (o.amount_cents ?? 0), 0);
      const pending = all.filter((o) => o.status === 'pending').length;
      return ok({
        gigs: gigs.count ?? 0,
        services: services.count ?? 0,
        listings: listings.count ?? 0,
        orders: all.length,
        pending_orders: pending,
        revenue_cents: revenue,
      });
    });

  // ---------------- Gigs ----------------

  register(server, ctx, 'list_gigs', 'List the seller\'s gigs, optionally filtered by status.', {
    status: STATUS.optional(),
    limit: z.number().int().min(1).max(100).optional(),
  }, 'read', async ({ status, limit }) => {
    let q = db.from('gigs').select('*').eq('seller_id', sellerId).order('created_at', { ascending: false });
    if (status) q = q.eq('status', status);
    if (limit) q = q.limit(limit);
    const { data, error } = await q;
    return error ? fail(error.message) : ok(data);
  });

  register(server, ctx, 'get_gig', 'Get a single gig by ID.', {
    id: z.string().uuid(),
  }, 'read', async ({ id }) => {
    const { data, error } = await db.from('gigs').select('*').eq('id', id).eq('seller_id', sellerId).single();
    return error ? fail(error.message) : ok(data);
  });

  register(server, ctx, 'create_gig',
    'Create a new gig (fixed-price offer). Slug is auto-generated from the title.', {
    title: z.string().min(3).max(120),
    description: z.string().optional(),
    category: z.string().optional(),
    price_cents: z.number().int().min(0),
    currency: z.string().length(3).optional(),
    delivery_days: z.number().int().positive().optional(),
    status: STATUS.optional(),
    tags: z.array(z.string()).optional(),
  }, 'write', async (a) => {
    const slug = `${slugify(a.title)}-${crypto.randomUUID().slice(0, 6)}`;
    const { data, error } = await db.from('gigs').insert({
      seller_id: sellerId,
      title: a.title,
      slug,
      description: a.description ?? '',
      category: a.category ?? null,
      price_cents: a.price_cents,
      currency: a.currency ?? 'USD',
      delivery_days: a.delivery_days ?? null,
      status: a.status ?? 'draft',
      tags: a.tags ?? [],
    }).select().single();
    return error ? fail(error.message) : ok(data);
  });

  register(server, ctx, 'update_gig', 'Update fields on an existing gig.', {
    id: z.string().uuid(),
    title: z.string().min(3).max(120).optional(),
    description: z.string().optional(),
    category: z.string().optional(),
    price_cents: z.number().int().min(0).optional(),
    currency: z.string().length(3).optional(),
    delivery_days: z.number().int().positive().nullable().optional(),
    status: STATUS.optional(),
    tags: z.array(z.string()).optional(),
  }, 'write', async ({ id, ...fields }) => {
    const patch = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));
    if (Object.keys(patch).length === 0) return fail('No fields to update.');
    const { data, error } = await db.from('gigs').update(patch).eq('id', id).eq('seller_id', sellerId).select().single();
    return error ? fail(error.message) : ok(data);
  });

  // ---------------- Services ----------------

  register(server, ctx, 'list_services', 'List the seller\'s services.', {
    status: STATUS.optional(),
  }, 'read', async ({ status }) => {
    let q = db.from('services').select('*').eq('seller_id', sellerId).order('created_at', { ascending: false });
    if (status) q = q.eq('status', status);
    const { data, error } = await q;
    return error ? fail(error.message) : ok(data);
  });

  register(server, ctx, 'get_service', 'Get a single service by ID.', {
    id: z.string().uuid(),
  }, 'read', async ({ id }) => {
    const { data, error } = await db.from('services').select('*').eq('id', id).eq('seller_id', sellerId).single();
    return error ? fail(error.message) : ok(data);
  });

  register(server, ctx, 'create_service',
    'Create a service offering (hourly, fixed or retainer pricing).', {
    title: z.string().min(3).max(120),
    description: z.string().optional(),
    pricing_model: z.enum(['hourly', 'fixed', 'retainer']).optional(),
    rate_cents: z.number().int().min(0),
    currency: z.string().length(3).optional(),
    status: STATUS.optional(),
  }, 'write', async (a) => {
    const { data, error } = await db.from('services').insert({
      seller_id: sellerId,
      title: a.title,
      description: a.description ?? '',
      pricing_model: a.pricing_model ?? 'hourly',
      rate_cents: a.rate_cents,
      currency: a.currency ?? 'USD',
      status: a.status ?? 'draft',
    }).select().single();
    return error ? fail(error.message) : ok(data);
  });

  register(server, ctx, 'update_service', 'Update fields on an existing service.', {
    id: z.string().uuid(),
    title: z.string().min(3).max(120).optional(),
    description: z.string().optional(),
    pricing_model: z.enum(['hourly', 'fixed', 'retainer']).optional(),
    rate_cents: z.number().int().min(0).optional(),
    currency: z.string().length(3).optional(),
    status: STATUS.optional(),
  }, 'write', async ({ id, ...fields }) => {
    const patch = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));
    if (Object.keys(patch).length === 0) return fail('No fields to update.');
    const { data, error } = await db.from('services').update(patch).eq('id', id).eq('seller_id', sellerId).select().single();
    return error ? fail(error.message) : ok(data);
  });

  // ---------------- Listings ----------------

  register(server, ctx, 'list_listings', 'List the seller\'s classified/product listings.', {
    status: z.enum(['draft', 'active', 'paused', 'sold', 'archived']).optional(),
  }, 'read', async ({ status }) => {
    let q = db.from('listings').select('*').eq('seller_id', sellerId).order('created_at', { ascending: false });
    if (status) q = q.eq('status', status);
    const { data, error } = await q;
    return error ? fail(error.message) : ok(data);
  });

  register(server, ctx, 'get_listing', 'Get a single listing by ID.', {
    id: z.string().uuid(),
  }, 'read', async ({ id }) => {
    const { data, error } = await db.from('listings').select('*').eq('id', id).eq('seller_id', sellerId).single();
    return error ? fail(error.message) : ok(data);
  });

  register(server, ctx, 'create_listing', 'Create a classified/product listing.', {
    title: z.string().min(3).max(160),
    description: z.string().optional(),
    category: z.string().optional(),
    price_cents: z.number().int().min(0).optional(),
    currency: z.string().length(3).optional(),
    status: z.enum(['draft', 'active', 'paused', 'sold', 'archived']).optional(),
    meta: z.record(z.any()).optional(),
  }, 'write', async (a) => {
    const { data, error } = await db.from('listings').insert({
      seller_id: sellerId,
      title: a.title,
      description: a.description ?? '',
      category: a.category ?? null,
      price_cents: a.price_cents ?? null,
      currency: a.currency ?? 'USD',
      status: a.status ?? 'draft',
      meta: a.meta ?? {},
    }).select().single();
    return error ? fail(error.message) : ok(data);
  });

  register(server, ctx, 'update_listing', 'Update fields on an existing listing.', {
    id: z.string().uuid(),
    title: z.string().min(3).max(160).optional(),
    description: z.string().optional(),
    category: z.string().optional(),
    price_cents: z.number().int().min(0).nullable().optional(),
    currency: z.string().length(3).optional(),
    status: z.enum(['draft', 'active', 'paused', 'sold', 'archived']).optional(),
    meta: z.record(z.any()).optional(),
  }, 'write', async ({ id, ...fields }) => {
    const patch = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));
    if (Object.keys(patch).length === 0) return fail('No fields to update.');
    const { data, error } = await db.from('listings').update(patch).eq('id', id).eq('seller_id', sellerId).select().single();
    return error ? fail(error.message) : ok(data);
  });

  // ---------------- Orders ----------------

  register(server, ctx, 'list_orders', 'List orders for this seller, newest first.', {
    status: ORDER_STATUS.optional(),
    limit: z.number().int().min(1).max(100).optional(),
  }, 'read', async ({ status, limit }) => {
    let q = db.from('orders').select('*').eq('seller_id', sellerId).order('created_at', { ascending: false });
    if (status) q = q.eq('status', status);
    if (limit) q = q.limit(limit);
    const { data, error } = await q;
    return error ? fail(error.message) : ok(data);
  });

  register(server, ctx, 'get_order', 'Get a single order by ID.', {
    id: z.string().uuid(),
  }, 'read', async ({ id }) => {
    const { data, error } = await db.from('orders').select('*').eq('id', id).eq('seller_id', sellerId).single();
    return error ? fail(error.message) : ok(data);
  });

  register(server, ctx, 'update_order_status',
    'Update an order\'s status (e.g. mark paid, in_progress, delivered, completed).', {
    id: z.string().uuid(),
    status: ORDER_STATUS,
    notes: z.string().optional(),
  }, 'write', async ({ id, status, notes }) => {
    const patch: Record<string, unknown> = { status };
    if (notes !== undefined) patch.notes = notes;
    const { data, error } = await db.from('orders').update(patch).eq('id', id).eq('seller_id', sellerId).select().single();
    return error ? fail(error.message) : ok(data);
  });
}
