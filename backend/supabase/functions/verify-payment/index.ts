// Verifies a Razorpay payment signature and marks the order paid.
// Deploy: supabase functions deploy verify-payment
// Secrets: RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const RAZORPAY_KEY_SECRET = Deno.env.get("RAZORPAY_KEY_SECRET")!;

const admin = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

async function hmacSha256Hex(message: string, secret: string) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(message)
  );
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);

  const authHeader = req.headers.get("Authorization") ?? "";
  const userClient = createClient(SUPABASE_URL, ANON_KEY, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: userData, error: userErr } = await userClient.auth.getUser();
  if (userErr || !userData.user) return json({ error: "login required" }, 401);

  let body: {
    razorpay_order_id?: string;
    razorpay_payment_id?: string;
    razorpay_signature?: string;
  };
  try {
    body = await req.json();
  } catch {
    return json({ error: "invalid json" }, 400);
  }
  const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = body;
  if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
    return json({ error: "missing payment fields" }, 400);
  }

  const expected = await hmacSha256Hex(
    `${razorpay_order_id}|${razorpay_payment_id}`,
    RAZORPAY_KEY_SECRET
  );
  if (expected !== razorpay_signature) {
    return json({ error: "invalid signature" }, 400);
  }

  const { data: order, error: findErr } = await admin
    .from("orders")
    .select("id, buyer_id, status")
    .eq("payment_order_id", razorpay_order_id)
    .single();
  if (findErr || !order) return json({ error: "order not found" }, 404);
  if (order.buyer_id !== userData.user.id) {
    return json({ error: "forbidden" }, 403);
  }
  if (order.status !== "pending") {
    return json({ ok: true, status: order.status }); // idempotent
  }

  const { error: updErr } = await admin
    .from("orders")
    .update({
      status: "paid",
      payment_id: razorpay_payment_id,
      updated_at: new Date().toISOString(),
    })
    .eq("id", order.id);
  if (updErr) return json({ error: "could not update order" }, 500);

  return json({ ok: true, status: "paid", orderId: order.id });
});
