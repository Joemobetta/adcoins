// AdCoins: create a Stripe Checkout session for the one-time Premium upgrade,
// and verify a returning session after payment.
// Runs with JWT verification on. Stripe secret keys stay server side (env secrets).
//
// Required project secrets (Supabase dashboard -> Edge Functions -> Secrets):
//   STRIPE_SECRET_KEY       sk_live_... or sk_test_...
//   STRIPE_WEBHOOK_SECRET   whsec_... (from the Stripe webhook endpoint)
//   APP_URL                 https://adcoins.pages.dev (your live site URL)
// Optional:
//   STRIPE_PRICE_ID         if set, used instead of inline price_data

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const STRIPE_SECRET_KEY = Deno.env.get("STRIPE_SECRET_KEY") ?? "";
const STRIPE_PRICE_ID = Deno.env.get("STRIPE_PRICE_ID") ?? "";
const APP_URL = (Deno.env.get("APP_URL") ?? "").replace(/\/+$/, "");

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });
}

async function rpc(name: string, args: Record<string, unknown>, key: string): Promise<unknown> {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(args),
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`${name} failed: ${r.status} ${text}`);
  return text ? JSON.parse(text) : null;
}

async function getConfig(): Promise<Record<string, unknown>> {
  const cfg = await rpc("ac_get_config", {}, ANON_KEY);
  return (cfg ?? {}) as Record<string, unknown>;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405);

  const auth = req.headers.get("Authorization") ?? "";
  if (!auth) return json({ ok: false, error: "not_authenticated" }, 401);

  // Who is calling?
  const userRes = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
    headers: { apikey: ANON_KEY, Authorization: auth },
  });
  if (!userRes.ok) return json({ ok: false, error: "not_authenticated" }, 401);
  const user = await userRes.json();
  if (!user?.id) return json({ ok: false, error: "not_authenticated" }, 401);

  if (!STRIPE_SECRET_KEY) {
    return json({
      ok: false,
      error: "stripe_not_configured",
      message: "Payments are not switched on yet. Stripe keys are missing on the server.",
    }, 503);
  }

  const stripeHeaders = {
    Authorization: `Bearer ${STRIPE_SECRET_KEY}`,
    "Content-Type": "application/x-www-form-urlencoded",
  };

  let body: Record<string, unknown> = {};
  try {
    body = await req.json();
  } catch {
    body = {};
  }
  const action = String(body.action ?? "create");

  // After Checkout redirects back, confirm the session was really paid.
  if (action === "verify") {
    const sessionId = String(body.session_id ?? "");
    if (!/^cs_[A-Za-z0-9_]+$/.test(sessionId)) {
      return json({ ok: false, error: "invalid_session" }, 400);
    }
    const sRes = await fetch(`https://api.stripe.com/v1/checkout/sessions/${sessionId}`, {
      headers: { Authorization: `Bearer ${STRIPE_SECRET_KEY}` },
    });
    if (!sRes.ok) return json({ ok: false, error: "stripe_error" }, 502);
    const session = await sRes.json();
    if (session.metadata?.user_id !== user.id) {
      return json({ ok: false, error: "session_user_mismatch" }, 403);
    }
    if (session.payment_status !== "paid") {
      return json({ ok: false, error: "not_paid", payment_status: session.payment_status }, 200);
    }
    const applied = await rpc("ac_apply_upgrade", {
      p_user_id: user.id,
      p_session_id: session.id,
      p_amount_cents: session.amount_total ?? 0,
      p_source: "stripe",
    }, SERVICE_KEY);
    return json({ ok: true, applied });
  }

  // Already premium?
  const meRes = await fetch(`${SUPABASE_URL}/rest/v1/rpc/ac_get_me`, {
    method: "POST",
    headers: { apikey: ANON_KEY, Authorization: auth, "Content-Type": "application/json" },
    body: "{}",
  });
  const me = (meRes.ok ? await meRes.json() : null) as { profile?: { is_premium?: boolean } } | null;
  if (me?.profile?.is_premium) {
    return json({ ok: false, error: "already_premium", message: "This account is already Premium." });
  }

  const cfg = await getConfig();
  const priceCents = Number(cfg.premium_price_cents ?? 500);

  // Where to send the user back. APP_URL is the trusted setting; fall back to
  // the calling Origin only while APP_URL is not configured yet.
  let base = APP_URL;
  if (!base) {
    const origin = req.headers.get("Origin") ?? "";
    if (/^https?:\/\/[a-z0-9.-]+(:\d+)?$/i.test(origin)) base = origin;
  }
  if (!base) return json({ ok: false, error: "app_url_missing" }, 500);

  const form = new URLSearchParams();
  form.set("mode", "payment");
  form.set("success_url", `${base}/upgrade.html?status=success&session_id={CHECKOUT_SESSION_ID}`);
  form.set("cancel_url", `${base}/upgrade.html?status=cancelled`);
  form.set("client_reference_id", user.id);
  form.set("metadata[user_id]", user.id);
  if (user.email) form.set("customer_email", user.email);
  form.set("line_items[0][quantity]", "1");
  if (STRIPE_PRICE_ID) {
    form.set("line_items[0][price]", STRIPE_PRICE_ID);
  } else {
    form.set("line_items[0][price_data][currency]", "usd");
    form.set("line_items[0][price_data][unit_amount]", String(priceCents));
    form.set("line_items[0][price_data][product_data][name]", "AdCoins Premium");
    form.set(
      "line_items[0][price_data][product_data][description]",
      "Pay once. Earn double coins per ad forever.",
    );
  }

  const sRes = await fetch("https://api.stripe.com/v1/checkout/sessions", {
    method: "POST",
    headers: stripeHeaders,
    body: form.toString(),
  });
  const session = await sRes.json();
  if (!sRes.ok || !session?.url) {
    console.error("stripe session create failed", sRes.status, JSON.stringify(session));
    return json({ ok: false, error: "stripe_error", message: session?.error?.message ?? "Stripe error" }, 502);
  }

  // Record the pending upgrade (service role bypasses RLS).
  await fetch(`${SUPABASE_URL}/rest/v1/ac_upgrades`, {
    method: "POST",
    headers: {
      apikey: SERVICE_KEY,
      Authorization: `Bearer ${SERVICE_KEY}`,
      "Content-Type": "application/json",
      Prefer: "return=minimal",
    },
    body: JSON.stringify({
      user_id: user.id,
      provider: "stripe",
      stripe_session_id: session.id,
      amount_cents: session.amount_total ?? priceCents,
      status: "pending",
    }),
  });

  return json({ ok: true, url: session.url, session_id: session.id });
});
