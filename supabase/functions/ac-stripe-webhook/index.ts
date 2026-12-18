// AdCoins: Stripe webhook for the one-time Premium upgrade.
// JWT verification is OFF because Stripe calls this URL directly; every
// request is checked against the Stripe webhook signing secret.
//
// Required project secrets:
//   STRIPE_SECRET_KEY       (used by ac-stripe-checkout)
//   STRIPE_WEBHOOK_SECRET   whsec_... from the Stripe webhook endpoint
//
// Stripe webhook endpoint URL:
//   https://snkmrmjqdkwkqkexhuvf.supabase.co/functions/v1/ac-stripe-webhook
// Events: checkout.session.completed, checkout.session.async_payment_succeeded

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const WEBHOOK_SECRET = Deno.env.get("STRIPE_WEBHOOK_SECRET") ?? "";

const encoder = new TextEncoder();

function toHex(buf: ArrayBuffer): string {
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function verifyStripeSignature(payload: string, header: string, secret: string): Promise<boolean> {
  const parts = header.split(",").map((p) => p.trim().split("="));
  const timestamp = parts.find((p) => p[0] === "t")?.[1] ?? "";
  const signatures = parts.filter((p) => p[0] === "v1").map((p) => p[1]).filter(Boolean);
  if (!timestamp || signatures.length === 0) return false;
  const age = Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp));
  if (!Number.isFinite(age) || age > 300) return false;
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = toHex(await crypto.subtle.sign("HMAC", key, encoder.encode(`${timestamp}.${payload}`)));
  return signatures.some((s) => timingSafeEqualHex(s, sig));
}

function text(body: string, status = 200): Response {
  return new Response(body, { status, headers: { "Content-Type": "text/plain" } });
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return text("method not allowed", 405);
  if (!WEBHOOK_SECRET) {
    console.error("STRIPE_WEBHOOK_SECRET is not set");
    return text("webhook not configured", 503);
  }
  const payload = await req.text();
  const sigHeader = req.headers.get("stripe-signature") ?? "";
  let valid = false;
  try {
    valid = await verifyStripeSignature(payload, sigHeader, WEBHOOK_SECRET);
  } catch (e) {
    console.error("signature check error", e);
  }
  if (!valid) return text("invalid signature", 400);

  let event: Record<string, any>;
  try {
    event = JSON.parse(payload);
  } catch {
    return text("invalid payload", 400);
  }

  const type = String(event?.type ?? "");
  const obj = event?.data?.object ?? {};
  if (
    (type === "checkout.session.completed" || type === "checkout.session.async_payment_succeeded") &&
    obj.payment_status === "paid"
  ) {
    const userId = obj.metadata?.user_id ?? obj.client_reference_id;
    if (!userId || !obj.id) {
      console.error("paid session missing user or id", obj.id);
      return text("missing user", 200);
    }
    const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/ac_apply_upgrade`, {
      method: "POST",
      headers: {
        apikey: SERVICE_KEY,
        Authorization: `Bearer ${SERVICE_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        p_user_id: userId,
        p_session_id: obj.id,
        p_amount_cents: obj.amount_total ?? 0,
        p_source: "stripe",
      }),
    });
    if (!r.ok) {
      console.error("apply upgrade failed", r.status, await r.text());
      return text("apply failed", 500);
    }
  }
  return text("ok", 200);
});
