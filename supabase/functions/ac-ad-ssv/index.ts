// AdCoins: server-side verification (SSV) callback for Google rewarded ads.
// JWT verification is OFF because Google calls this URL directly.
//
// Setup once Joseph has a publisher ID:
//   1. In Google Ad Manager (or AdSense) set the rewarded ad unit's
//      server-side verification URL to:
//        https://snkmrmjqdkwkqkexhuvf.supabase.co/functions/v1/ac-ad-ssv
//   2. The app passes the AdCoins view id as the custom data string
//      (custom_data=<view uuid>). Google signs it and sends it back here.
//   3. This function verifies Google's ECDSA signature, then credits coins
//      through ac_complete_ad(..., p_verified = true) as service_role.
//
// Only signed callbacks can credit coins. A client can never call this path
// without a valid Google signature, and each transaction_id is used once.

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const KEYS_URL = Deno.env.get("SSV_KEYS_URL") ||
  "https://gstatic.com/admob/reward/verifier-keys.json";

type SsvKey = { keyId: number; pem: string };
let cachedKeys: { at: number; keys: SsvKey[] } | null = null;

function text(body: string, status = 200): Response {
  return new Response(body, { status, headers: { "Content-Type": "text/plain" } });
}

function base64ToBytes(b64: string): Uint8Array {
  const clean = b64.replace(/-/g, "+").replace(/_/g, "/").replace(/\s+/g, "");
  const pad = clean.length % 4 === 0 ? "" : "=".repeat(4 - (clean.length % 4));
  const bin = atob(clean + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function toPem(raw: string): string {
  const v = raw.trim();
  if (v.includes("BEGIN PUBLIC KEY")) return v;
  const body = v.replace(/\s+/g, "").match(/.{1,64}/g)?.join("\n") ?? v;
  return `-----BEGIN PUBLIC KEY-----\n${body}\n-----END PUBLIC KEY-----`;
}

async function loadKeys(): Promise<SsvKey[]> {
  if (cachedKeys && Date.now() - cachedKeys.at < 3600_000) return cachedKeys.keys;
  const res = await fetch(KEYS_URL, { headers: { "Cache-Control": "no-cache" } });
  if (!res.ok) throw new Error(`key fetch failed: ${res.status}`);
  const data = await res.json();
  const list = Array.isArray(data.keys) ? data.keys : [];
  const keys: SsvKey[] = [];
  for (const k of list) {
    const raw = k.pem ?? k.key ?? k.publicKey ?? k.public_key ?? "";
    if (k.keyId !== undefined && raw) {
      keys.push({ keyId: Number(k.keyId), pem: toPem(String(raw)) });
    }
  }
  if (keys.length === 0) throw new Error("no ssv keys found");
  cachedKeys = { at: Date.now(), keys };
  return keys;
}

// WebCrypto ECDSA verify wants raw r||s, Google sends an ASN.1 DER signature.
function derToRaw(der: Uint8Array): Uint8Array {
  let offset = 0;
  if (der[offset++] !== 0x30) throw new Error("bad signature");
  let len = der[offset++];
  if (len & 0x80) {
    const n = len & 0x7f;
    len = 0;
    for (let i = 0; i < n; i++) len = (len << 8) | der[offset++];
  }
  const readInt = () => {
    if (der[offset++] !== 0x02) throw new Error("bad signature");
    let l = der[offset++];
    if (l & 0x80) {
      const n = l & 0x7f;
      l = 0;
      for (let i = 0; i < n; i++) l = (l << 8) | der[offset++];
    }
    let v = der.slice(offset, offset + l);
    offset += l;
    while (v.length > 0 && v[0] === 0) v = v.slice(1);
    return v;
  };
  const r = readInt();
  const s = readInt();
  const out = new Uint8Array(64);
  out.set(r.slice(-32), 32 - Math.min(32, r.length));
  out.set(s.slice(-32), 64 - Math.min(32, s.length));
  return out;
}

async function verifySignature(rawQuery: string): Promise<URLSearchParams | null> {
  const sigIdx = rawQuery.lastIndexOf("&signature=");
  if (sigIdx < 0) return null;
  const message = rawQuery.slice(0, sigIdx);
  const params = new URLSearchParams(rawQuery);
  const signature = params.get("signature");
  const keyId = params.get("key_id");
  if (!signature || !keyId) return null;

  const keys = await loadKeys();
  const entry = keys.find((k) => String(k.keyId) === String(keyId));
  if (!entry) return null;

  try {
    const pemBody = entry.pem.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
    const spki = base64ToBytes(pemBody);
    const key = await crypto.subtle.importKey(
      "spki",
      spki,
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["verify"],
    );
    const rawSig = derToRaw(base64ToBytes(signature));
    return (await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      key,
      rawSig,
      new TextEncoder().encode(message),
    ))
      ? params
      : null;
  } catch (_e) {
    // Malformed signature or key: treat as an invalid signature.
    return null;
  }
}

Deno.serve(async (req) => {
  const url = new URL(req.url);
  const rawQuery = url.search.startsWith("?") ? url.search.slice(1) : url.search;
  if (!rawQuery) return text("missing parameters", 400);

  let params: URLSearchParams | null = null;
  try {
    params = await verifySignature(rawQuery);
  } catch (e) {
    console.error("ssv verify error", e);
    return text("verification error", 500);
  }
  if (!params) return text("invalid signature", 403);

  const customData = (params.get("custom_data") ?? "").trim();
  const txn = (params.get("transaction_id") ?? "").trim();
  const uuid = customData.replace(/^v=/, "");
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(uuid)) {
    return text("invalid custom_data", 400);
  }
  if (!txn) return text("missing transaction_id", 400);

  const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/ac_complete_ad`, {
    method: "POST",
    headers: {
      apikey: SERVICE_KEY,
      Authorization: `Bearer ${SERVICE_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      p_view_id: uuid,
      p_verified: true,
      p_proof: {
        source: "google_ssv",
        transaction_id: txn,
        key_id: params.get("key_id"),
        ad_network: params.get("ad_network"),
        ad_unit: params.get("ad_unit"),
        timestamp: params.get("timestamp"),
        reward_item: params.get("reward_item"),
        reward_amount: params.get("reward_amount"),
        user_id: params.get("user_id"),
      },
    }),
  });

  const body = await r.text();
  if (!r.ok) {
    console.error("ssv credit failed", r.status, body);
    return text("credit failed", 500);
  }
  console.log("ssv callback", customData, txn, body);
  return text("ok", 200);
});
