// AdCoins: start a rewarded ad view.
// Runs with JWT verification on. Records the caller's IP and device hints
// (from the request headers) and lets the database enforce the daily cap,
// the cooldown, and "one watch at a time per account".

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";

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

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405);

  const auth = req.headers.get("Authorization") ?? "";
  if (!auth) return json({ ok: false, error: "not_authenticated" }, 401);

  let body: Record<string, unknown> = {};
  try {
    body = await req.json();
  } catch {
    body = {};
  }

  const ip = req.headers.get("cf-connecting-ip") ||
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip") || "";
  const ua = req.headers.get("user-agent") || "";

  const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/ac_start_ad`, {
    method: "POST",
    headers: {
      apikey: ANON_KEY,
      Authorization: auth,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      p_device_id: String(body.device_id ?? "").slice(0, 64),
      p_ip: ip.slice(0, 64),
      p_user_agent: ua.slice(0, 300),
    }),
  });

  const text = await r.text();
  return new Response(text || "{}", {
    status: r.status,
    headers: { ...cors, "Content-Type": "application/json" },
  });
});
