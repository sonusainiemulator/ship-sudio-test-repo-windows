// Creates a pending marketplace order and a Razorpay order for it.
// Deploy: supabase functions deploy create-order
// Secrets: RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const RAZORPAY_KEY_ID = Deno.env.get("RAZORPAY_KEY_ID")!;
const RAZORPAY_KEY_SECRET = Deno.env.get("RAZORPAY_KEY_SECRET")!;

const admin = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);

  const authHeader = req.headers.get("Authorization") ?? "";
  const userClient = createClient(SUPABASE_URL, ANON_KEY, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: userData, error: userErr } = await userClient.auth.getUser();
  if (userErr || !userData.user) return json({ error: "login required" }, 401);
  const buyerId = userData.user.id;

  let body: { gig_id?: string; package_tier?: string; brief?: string };
  try {
    body = await req.json();
  } catch {
    return json({ error: "invalid json" }, 400);
  }
  if (!body.gig_id) return json({ error: "gig_id required" }, 400);

  const { data: gig, error: gigErr } = await admin
    .from("gigs")
    .select("id, seller_id, title, status, price_cents, currency, packages")
    .eq("id", body.gig_id)
    .single();
  if (gigErr || !gig) return json({ error: "gig not found" }, 404);
  if (gig.status !== "active") return json({ error: "gig is not available" }, 400);
  if (gig.seller_id === buyerId) return json({ error: "cannot order your own gig" }, 400);

  // Resolve the selected package tier; fall back to the gig's base price.
  const packages = Array.isArray(gig.packages) ? gig.packages : [];
  const pkg = body.package_tier
    ? packages.find((p: any) => p.tier === body.package_tier)
    : packages.find((p: any) => p.tier === "standard") ?? packages[0];
  const amountCents = pkg?.price_cents ?? gig.price_cents;
  const currency = pkg?.currency ?? gig.currency ?? "USD";
  if (!amountCents || amountCents <= 0) {
    return json({ error: "gig has no price" }, 400);
  }

  const { data: profile } = await admin
    .from("profiles")
    .select("display_name, username")
    .eq("id", buyerId)
    .single();

  const { data: order, error: orderErr } = await admin
    .from("orders")
    .insert({
      seller_id: gig.seller_id,
      gig_id: gig.id,
      buyer_id: buyerId,
      buyer_name: profile?.display_name ?? profile?.username ?? null,
      buyer_email: userData.user.email ?? null,
      package_tier: pkg?.tier ?? body.package_tier ?? null,
      brief: body.brief?.slice(0, 4000) ?? null,
      amount_cents: amountCents,
      currency,
      status: "pending",
      payment_provider: "razorpay",
      notes: pkg?.title ? `${gig.title} — ${pkg.title}` : gig.title,
    })
    .select("id")
    .single();
  if (orderErr || !order) return json({ error: "could not create order" }, 500);

  const rzpRes = await fetch("https://api.razorpay.com/v1/orders", {
    method: "POST",
    headers: {
      Authorization: `Basic ${btoa(`${RAZORPAY_KEY_ID}:${RAZORPAY_KEY_SECRET}`)}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      amount: amountCents, // smallest currency unit (cents/paise) — matches price_cents
      currency,
      receipt: `order_${order.id.slice(0, 8)}`,
      notes: { order_id: order.id, gig_id: gig.id, buyer_id: buyerId },
    }),
  });
  if (!rzpRes.ok) {
    await admin.from("orders").delete().eq("id", order.id);
    return json({ error: "payment provider error" }, 502);
  }
  const rzpOrder = await rzpRes.json();

  await admin
    .from("orders")
    .update({ payment_order_id: rzpOrder.id })
    .eq("id", order.id);

  return json({
    orderId: order.id,
    razorpayOrderId: rzpOrder.id,
    amountCents,
    amount: rzpOrder.amount,
    currency,
    keyId: RAZORPAY_KEY_ID,
    prefill: {
      name: profile?.display_name ?? "",
      email: userData.user.email ?? "",
    },
    description: pkg?.title ? `${gig.title} — ${pkg.title}` : gig.title,
  });
});
