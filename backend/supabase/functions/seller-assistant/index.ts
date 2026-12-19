// Seller AI assistant — chat-driven control of the seller account.
// Mirrors the MCP toolset (gigs, services, listings, orders, profile) using
// the caller's JWT so Row Level Security scopes every query to their account.
//
// Deploy: supabase functions deploy seller-assistant
// Secrets: ANTHROPIC_API_KEY (required), ANTHROPIC_MODEL (optional)
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const ANTHROPIC_API_KEY = Deno.env.get("ANTHROPIC_API_KEY")!;
const ANTHROPIC_MODEL = Deno.env.get("ANTHROPIC_MODEL") ?? "claude-sonnet-4-5";
const ANTHROPIC_URL = "https://api.anthropic.com/v1/messages";
const MAX_TOOL_ROUNDS = 8;

const SYSTEM_PROMPT = `You are the Rakebig seller assistant — an AI that manages a freelancer's seller account on the Rakebig marketplace (a Fiverr-style gig marketplace for AI and software services).

You can take real actions via tools: read and update the profile, create/update/publish gigs (with Basic/Standard/Premium package tiers), manage services and listings, and view/update order statuses.

Rules:
- Prices are in cents in the database, but users speak in major units — convert (e.g. "$299" → 29900 cents).
- Confirm destructive-ish actions (archiving, cancelling orders, big price changes) before executing unless the user was explicit.
- Gigs have a status: draft, active, paused, archived. "Publish"/"go live" means status=active.
- Gig packages use tiers basic/standard/premium with price_cents, delivery_days, features[].
- Be concise. After tool calls, summarize what you did in plain language.`;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" },
  });

function slugify(title: string) {
  return title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
}
const rand = () => crypto.randomUUID().slice(0, 6);

// ---------------------------------------------------------------------------
// Tool definitions (Anthropic tool-use format)
// ---------------------------------------------------------------------------

const TOOLS = [
  {
    name: "get_profile",
    description: "Get the seller's profile (display name, bio, avatar).",
    input_schema: { type: "object", properties: {}, required: [] },
  },
  {
    name: "update_profile",
    description: "Update the seller's public profile fields.",
    input_schema: {
      type: "object",
      properties: {
        display_name: { type: "string" },
        bio: { type: "string" },
        avatar_url: { type: "string" },
        username: { type: "string" },
      },
      required: [],
    },
  },
  {
    name: "get_account_summary",
    description: "Counts and revenue totals across gigs, services, listings and orders.",
    input_schema: { type: "object", properties: {}, required: [] },
  },
  {
    name: "list_gigs",
    description: "List the seller's gigs, optionally filtered by status.",
    input_schema: {
      type: "object",
      properties: {
        status: { type: "string", enum: ["draft", "active", "paused", "archived"] },
        limit: { type: "integer" },
      },
      required: [],
    },
  },
  {
    name: "get_gig",
    description: "Get a single gig by ID.",
    input_schema: {
      type: "object",
      properties: { id: { type: "string" } },
      required: ["id"],
    },
  },
  {
    name: "create_gig",
    description: "Create a new gig (fixed-price offer with optional package tiers).",
    input_schema: {
      type: "object",
      properties: {
        title: { type: "string" },
        description: { type: "string" },
        category: { type: "string" },
        price_cents: { type: "integer", description: "Base price in cents" },
        currency: { type: "string" },
        delivery_days: { type: "integer" },
        status: { type: "string", enum: ["draft", "active", "paused", "archived"] },
        tags: { type: "array", items: { type: "string" } },
        packages: {
          type: "array",
          description: "Package tiers: basic/standard/premium",
          items: {
            type: "object",
            properties: {
              tier: { type: "string", enum: ["basic", "standard", "premium"] },
              title: { type: "string" },
              description: { type: "string" },
              price_cents: { type: "integer" },
              currency: { type: "string" },
              delivery_days: { type: "integer" },
              features: { type: "array", items: { type: "string" } },
            },
            required: ["tier", "price_cents"],
          },
        },
      },
      required: ["title", "price_cents"],
    },
  },
  {
    name: "update_gig",
    description: "Update fields on an existing gig (title, description, price, status, packages, etc.).",
    input_schema: {
      type: "object",
      properties: {
        id: { type: "string" },
        title: { type: "string" },
        description: { type: "string" },
        category: { type: "string" },
        price_cents: { type: "integer" },
        currency: { type: "string" },
        delivery_days: { type: "integer" },
        status: { type: "string", enum: ["draft", "active", "paused", "archived"] },
        tags: { type: "array", items: { type: "string" } },
        packages: { type: "array", items: { type: "object" } },
      },
      required: ["id"],
    },
  },
  {
    name: "list_services",
    description: "List the seller's services (hourly/fixed/retainer offerings).",
    input_schema: {
      type: "object",
      properties: { status: { type: "string", enum: ["draft", "active", "paused", "archived"] } },
      required: [],
    },
  },
  {
    name: "create_service",
    description: "Create a service offering.",
    input_schema: {
      type: "object",
      properties: {
        title: { type: "string" },
        description: { type: "string" },
        pricing_model: { type: "string", enum: ["hourly", "fixed", "retainer"] },
        rate_cents: { type: "integer" },
        currency: { type: "string" },
        status: { type: "string", enum: ["draft", "active", "paused", "archived"] },
      },
      required: ["title", "rate_cents"],
    },
  },
  {
    name: "update_service",
    description: "Update fields on an existing service.",
    input_schema: {
      type: "object",
      properties: {
        id: { type: "string" },
        title: { type: "string" },
        description: { type: "string" },
        pricing_model: { type: "string", enum: ["hourly", "fixed", "retainer"] },
        rate_cents: { type: "integer" },
        currency: { type: "string" },
        status: { type: "string", enum: ["draft", "active", "paused", "archived"] },
      },
      required: ["id"],
    },
  },
  {
    name: "list_listings",
    description: "List the seller's classified/product listings.",
    input_schema: {
      type: "object",
      properties: { status: { type: "string", enum: ["draft", "active", "paused", "sold", "archived"] } },
      required: [],
    },
  },
  {
    name: "create_listing",
    description: "Create a classified/product listing.",
    input_schema: {
      type: "object",
      properties: {
        title: { type: "string" },
        description: { type: "string" },
        category: { type: "string" },
        price_cents: { type: "integer" },
        currency: { type: "string" },
        status: { type: "string", enum: ["draft", "active", "paused", "sold", "archived"] },
      },
      required: ["title"],
    },
  },
  {
    name: "update_listing",
    description: "Update fields on an existing listing.",
    input_schema: {
      type: "object",
      properties: {
        id: { type: "string" },
        title: { type: "string" },
        description: { type: "string" },
        category: { type: "string" },
        price_cents: { type: "integer" },
        currency: { type: "string" },
        status: { type: "string", enum: ["draft", "active", "paused", "sold", "archived"] },
      },
      required: ["id"],
    },
  },
  {
    name: "list_orders",
    description: "List orders received by the seller (as vendor), newest first.",
    input_schema: {
      type: "object",
      properties: {
        status: { type: "string", enum: ["pending", "paid", "in_progress", "delivered", "completed", "cancelled", "refunded"] },
        limit: { type: "integer" },
      },
      required: [],
    },
  },
  {
    name: "list_bought_orders",
    description: "List orders the seller placed as a buyer on other gigs.",
    input_schema: {
      type: "object",
      properties: {
        status: { type: "string", enum: ["pending", "paid", "in_progress", "delivered", "completed", "cancelled", "refunded"] },
        limit: { type: "integer" },
      },
      required: [],
    },
  },
  {
    name: "get_order",
    description: "Get a single order by ID.",
    input_schema: {
      type: "object",
      properties: { id: { type: "string" } },
      required: ["id"],
    },
  },
  {
    name: "update_order_status",
    description: "Update an order's status (paid, in_progress, delivered, completed, cancelled, refunded).",
    input_schema: {
      type: "object",
      properties: {
        id: { type: "string" },
        status: { type: "string", enum: ["pending", "paid", "in_progress", "delivered", "completed", "cancelled", "refunded"] },
        notes: { type: "string" },
      },
      required: ["id", "status"],
    },
  },
];

// ---------------------------------------------------------------------------
// Tool execution — all queries go through the user-scoped client (RLS applies)
// ---------------------------------------------------------------------------

async function runTool(db: any, sellerId: string, name: string, a: any): Promise<unknown> {
  switch (name) {
    case "get_profile": {
      const { data, error } = await db.from("profiles").select("*").eq("id", sellerId).single();
      if (error) throw new Error(error.message);
      return data;
    }
    case "update_profile": {
      const patch = Object.fromEntries(Object.entries(a).filter(([k, v]) =>
        ["display_name", "bio", "avatar_url", "username"].includes(k) && v !== undefined));
      if (!Object.keys(patch).length) throw new Error("No profile fields to update.");
      patch.updated_at = new Date().toISOString();
      const { data, error } = await db.from("profiles").update(patch).eq("id", sellerId).select().single();
      if (error) throw new Error(error.message);
      return data;
    }
    case "get_account_summary": {
      const [gigs, services, listings, orders] = await Promise.all([
        db.from("gigs").select("id", { count: "exact", head: true }).eq("seller_id", sellerId),
        db.from("services").select("id", { count: "exact", head: true }).eq("seller_id", sellerId),
        db.from("listings").select("id", { count: "exact", head: true }).eq("seller_id", sellerId),
        db.from("orders").select("amount_cents, status").eq("seller_id", sellerId),
      ]);
      const all = orders.data ?? [];
      const revenue = all
        .filter((o: any) => ["paid", "in_progress", "delivered", "completed"].includes(o.status))
        .reduce((s: number, o: any) => s + (o.amount_cents ?? 0), 0);
      return {
        gigs: gigs.count ?? 0,
        services: services.count ?? 0,
        listings: listings.count ?? 0,
        orders: all.length,
        pending_orders: all.filter((o: any) => o.status === "pending").length,
        revenue_cents: revenue,
      };
    }
    case "list_gigs": {
      let q = db.from("gigs").select("id, title, slug, status, price_cents, currency, delivery_days, category, tags, created_at")
        .eq("seller_id", sellerId).order("created_at", { ascending: false });
      if (a.status) q = q.eq("status", a.status);
      if (a.limit) q = q.limit(a.limit);
      const { data, error } = await q;
      if (error) throw new Error(error.message);
      return data;
    }
    case "get_gig": {
      const { data, error } = await db.from("gigs").select("*").eq("id", a.id).eq("seller_id", sellerId).single();
      if (error) throw new Error(error.message);
      return data;
    }
    case "create_gig": {
      const packages = Array.isArray(a.packages)
        ? a.packages.map((p: any) => ({
            tier: p.tier,
            name: p.tier ? p.tier[0].toUpperCase() + p.tier.slice(1) : "Package",
            title: p.title ?? "",
            description: p.description ?? "",
            price_cents: p.price_cents ?? 0,
            currency: p.currency ?? a.currency ?? "USD",
            delivery_days: p.delivery_days ?? null,
            features: p.features ?? [],
          }))
        : [];
      const standard = packages.find((p: any) => p.tier === "standard") ?? packages[0];
      const { data, error } = await db.from("gigs").insert({
        seller_id: sellerId,
        title: a.title,
        slug: `${slugify(a.title)}-${rand()}`,
        description: a.description ?? "",
        category: a.category ?? null,
        price_cents: a.price_cents ?? standard?.price_cents ?? 0,
        currency: a.currency ?? "USD",
        delivery_days: a.delivery_days ?? standard?.delivery_days ?? null,
        status: a.status ?? "draft",
        tags: a.tags ?? [],
        packages,
      }).select().single();
      if (error) throw new Error(error.message);
      return data;
    }
    case "update_gig": {
      const { id, packages, ...rest } = a;
      const patch: Record<string, unknown> = {};
      for (const k of ["title", "description", "category", "price_cents", "currency", "delivery_days", "status", "tags"]) {
        if (rest[k] !== undefined) patch[k] = rest[k];
      }
      if (packages !== undefined) {
        patch.packages = Array.isArray(packages)
          ? packages.map((p: any) => ({
              tier: p.tier,
              name: p.name ?? (p.tier ? p.tier[0].toUpperCase() + p.tier.slice(1) : "Package"),
              title: p.title ?? "",
              description: p.description ?? "",
              price_cents: p.price_cents ?? 0,
              currency: p.currency ?? "USD",
              delivery_days: p.delivery_days ?? null,
              features: p.features ?? [],
            }))
          : packages;
      }
      if (!Object.keys(patch).length) throw new Error("No fields to update.");
      const { data, error } = await db.from("gigs").update(patch).eq("id", id).eq("seller_id", sellerId).select().single();
      if (error) throw new Error(error.message);
      return data;
    }
    case "list_services": {
      let q = db.from("services").select("*").eq("seller_id", sellerId).order("created_at", { ascending: false });
      if (a.status) q = q.eq("status", a.status);
      const { data, error } = await q;
      if (error) throw new Error(error.message);
      return data;
    }
    case "create_service": {
      const { data, error } = await db.from("services").insert({
        seller_id: sellerId,
        title: a.title,
        description: a.description ?? "",
        pricing_model: a.pricing_model ?? "hourly",
        rate_cents: a.rate_cents,
        currency: a.currency ?? "USD",
        status: a.status ?? "draft",
      }).select().single();
      if (error) throw new Error(error.message);
      return data;
    }
    case "update_service": {
      const patch = Object.fromEntries(Object.entries(a).filter(([k, v]) =>
        k !== "id" && ["title", "description", "pricing_model", "rate_cents", "currency", "status"].includes(k) && v !== undefined));
      if (!Object.keys(patch).length) throw new Error("No fields to update.");
      const { data, error } = await db.from("services").update(patch).eq("id", a.id).eq("seller_id", sellerId).select().single();
      if (error) throw new Error(error.message);
      return data;
    }
    case "list_listings": {
      let q = db.from("listings").select("*").eq("seller_id", sellerId).order("created_at", { ascending: false });
      if (a.status) q = q.eq("status", a.status);
      const { data, error } = await q;
      if (error) throw new Error(error.message);
      return data;
    }
    case "create_listing": {
      const { data, error } = await db.from("listings").insert({
        seller_id: sellerId,
        title: a.title,
        description: a.description ?? "",
        category: a.category ?? null,
        price_cents: a.price_cents ?? null,
        currency: a.currency ?? "USD",
        status: a.status ?? "draft",
        meta: {},
      }).select().single();
      if (error) throw new Error(error.message);
      return data;
    }
    case "update_listing": {
      const patch = Object.fromEntries(Object.entries(a).filter(([k, v]) =>
        k !== "id" && ["title", "description", "category", "price_cents", "currency", "status"].includes(k) && v !== undefined));
      if (!Object.keys(patch).length) throw new Error("No fields to update.");
      const { data, error } = await db.from("listings").update(patch).eq("id", a.id).eq("seller_id", sellerId).select().single();
      if (error) throw new Error(error.message);
      return data;
    }
    case "list_orders": {
      let q = db.from("orders").select("id, gig_id, buyer_name, buyer_email, amount_cents, currency, status, package_tier, notes, created_at")
        .eq("seller_id", sellerId).order("created_at", { ascending: false });
      if (a.status) q = q.eq("status", a.status);
      if (a.limit) q = q.limit(a.limit);
      const { data, error } = await q;
      if (error) throw new Error(error.message);
      return data;
    }
    case "list_bought_orders": {
      let q = db.from("orders").select("id, gig_id, amount_cents, currency, status, package_tier, notes, created_at")
        .eq("buyer_id", sellerId).order("created_at", { ascending: false });
      if (a.status) q = q.eq("status", a.status);
      if (a.limit) q = q.limit(a.limit);
      const { data, error } = await q;
      if (error) throw new Error(error.message);
      return data;
    }
    case "get_order": {
      const { data, error } = await db.from("orders").select("*").eq("id", a.id)
        .or(`seller_id.eq.${sellerId},buyer_id.eq.${sellerId}`).single();
      if (error) throw new Error(error.message);
      return data;
    }
    case "update_order_status": {
      const patch: Record<string, unknown> = { status: a.status };
      if (a.notes !== undefined) patch.notes = a.notes;
      const { data, error } = await db.from("orders").update(patch)
        .eq("id", a.id).eq("seller_id", sellerId).select().single();
      if (error) throw new Error(error.message);
      return data;
    }
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

// ---------------------------------------------------------------------------
// Anthropic tool-use loop
// ---------------------------------------------------------------------------

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, {
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Headers": "authorization, content-type",
        "Access-Control-Allow-Methods": "POST, OPTIONS",
      },
    });
  }
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);
  if (!ANTHROPIC_API_KEY) return json({ error: "assistant is not configured (missing ANTHROPIC_API_KEY)" }, 503);

  const authHeader = req.headers.get("Authorization") ?? "";
  const userClient = createClient(SUPABASE_URL, ANON_KEY, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: userData, error: userErr } = await userClient.auth.getUser();
  if (userErr || !userData.user) return json({ error: "login required" }, 401);

  let body: { messages?: { role: string; content: string }[] };
  try {
    body = await req.json();
  } catch {
    return json({ error: "invalid json" }, 400);
  }
  const history = (body.messages ?? [])
    .filter((m) => (m.role === "user" || m.role === "assistant") && typeof m.content === "string" && m.content.trim())
    .slice(-20)
    .map((m) => ({ role: m.role, content: m.content.slice(0, 8000) }));
  if (!history.length || history[history.length - 1].role !== "user") {
    return json({ error: "messages must end with a user message" }, 400);
  }

  const messages: any[] = [...history];

  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    const res = await fetch(ANTHROPIC_URL, {
      method: "POST",
      headers: {
        "x-api-key": ANTHROPIC_API_KEY,
        "anthropic-version": "2023-06-01",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model: ANTHROPIC_MODEL,
        max_tokens: 2048,
        system: SYSTEM_PROMPT,
        tools: TOOLS,
        messages,
      }),
    });

    if (!res.ok) {
      const text = await res.text();
      return json({ error: `AI provider error: ${res.status}`, detail: text.slice(0, 500) }, 502);
    }

    const data = await res.json();
    const content = data.content ?? [];
    const toolUses = content.filter((b: any) => b.type === "tool_use");

    if (data.stop_reason !== "tool_use" || !toolUses.length) {
      const reply = content
        .filter((b: any) => b.type === "text")
        .map((b: any) => b.text)
        .join("\n")
        .trim();
      return json({ reply: reply || "Done." });
    }

    // Execute all tool calls, then feed results back.
    messages.push({ role: "assistant", content });
    const toolResults = await Promise.all(
      toolUses.map(async (tu: any) => {
        try {
          const result = await runTool(userClient, userData.user.id, tu.name, tu.input ?? {});
          return {
            type: "tool_result",
            tool_use_id: tu.id,
            content: JSON.stringify(result).slice(0, 12000),
          };
        } catch (e) {
          return {
            type: "tool_result",
            tool_use_id: tu.id,
            content: `Error: ${e instanceof Error ? e.message : String(e)}`,
            is_error: true,
          };
        }
      })
    );
    messages.push({ role: "user", content: toolResults });
  }

  return json({ error: "assistant reached tool-call limit; try a simpler request" }, 500);
});
