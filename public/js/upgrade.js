// AdCoins: Upgrade page (Stripe Checkout, one-time $5 Premium).
(function () {
  const AC = window.AC;
  const $ = function (id) { return document.getElementById(id); };
  let me = null;

  function showMsg(text, kind) {
    const el = $("upgrade-msg");
    if (!text) { el.className = "note hide"; el.textContent = ""; return; }
    el.className = "note " + (kind || "info");
    el.textContent = text;
  }

  function renderConfig(cfg) {
    const set = function (id, t) { const el = $(id); if (el) el.textContent = t; };
    const price = AC.usd(cfg.premium_price_cents);
    set("price-top", price);
    set("price-bottom", price);
    set("cmp-free", AC.fmt(cfg.coins_per_ad_free) + " coins");
    set("cmp-premium", AC.fmt(cfg.coins_per_ad_premium) + " coins");
    set("cmp-cap", String(cfg.daily_ad_cap));
    set("cmp-cap2", String(cfg.daily_ad_cap));
    set("cmp-min", AC.usd(cfg.payout_min_cents));
    set("cmp-min2", AC.usd(cfg.payout_min_cents));
    set("cmp-price", price + " once");
    set("max-free", AC.fmt(cfg.coins_per_ad_free * cfg.daily_ad_cap));
    set("max-premium", AC.fmt(cfg.coins_per_ad_premium * cfg.daily_ad_cap));
    set("premium-rate", AC.fmt(cfg.coins_per_ad_premium));
  }

  function render() {
    const btn = $("pay-btn");
    if (me.profile.is_premium) {
      $("already-premium").classList.remove("hide");
      btn.classList.add("hide");
      return;
    }
    btn.classList.remove("hide");
    btn.disabled = false;
    btn.textContent = "Get Premium — " + AC.usd(me.premium_price_cents) + " once";
  }

  async function startCheckout() {
    const btn = $("pay-btn");
    btn.disabled = true;
    btn.textContent = "Opening secure checkout…";
    showMsg("");
    try {
      const res = await AC.callFn("ac-stripe-checkout", { action: "create" });
      const data = res.data || {};
      if (res.ok && data.ok && data.url) {
        location.href = data.url;
        return;
      }
      if (data.error === "stripe_not_configured") {
        $("not-configured").classList.remove("hide");
        btn.disabled = true;
        btn.textContent = "Checkout not open yet";
        return;
      }
      if (data.error === "already_premium") {
        me = await AC.me();
        render();
        return;
      }
      showMsg(data.message || "Could not start checkout. Please try again.", "err");
    } catch (e) {
      showMsg(AC.errorText(e), "err");
    }
    btn.disabled = false;
    btn.textContent = "Get Premium — " + AC.usd(me.premium_price_cents) + " once";
  }

  async function verifyReturn(sessionId) {
    showMsg("Confirming your payment with Stripe…", "info");
    try {
      const res = await AC.callFn("ac-stripe-checkout", { action: "verify", session_id: sessionId });
      const data = res.data || {};
      if (res.ok && data.ok) {
        me = await AC.me();
        render();
        showMsg("Payment confirmed. Premium is active on your account. You now earn " + AC.fmt(me.coins_per_ad) + " coins per ad.", "ok");
        history.replaceState(null, "", "/upgrade.html");
        return;
      }
      if (data.error === "not_paid") {
        showMsg("Stripe has not marked this payment as paid yet. Wait a moment and refresh this page. You are not charged twice.", "warn");
        return;
      }
      showMsg(data.message || "We could not confirm the payment yet. If you were charged, contact joseph@joemobetta.com.", "err");
    } catch (e) {
      showMsg(AC.errorText(e), "err");
    }
  }

  async function init() {
    const session = await AC.requireAuth();
    if (!session) return;
    AC.mountTabbar("upgrade");
    $("signout-btn").addEventListener("click", function (e) { e.preventDefault(); AC.signOut(); });
    $("pay-btn").addEventListener("click", startCheckout);

    const p = new URLSearchParams(location.search);
    const status = p.get("status");
    const sessionId = p.get("session_id");

    try {
      const [cfg, meData] = await Promise.all([AC.rpc("ac_get_config"), AC.me()]);
      me = meData;
      renderConfig(cfg);
      render();
    } catch (e) {
      AC.toast(AC.errorText(e), "err");
    }

    if (status === "cancelled") {
      showMsg("Checkout cancelled. You were not charged.", "info");
    } else if (status === "success" && sessionId) {
      await verifyReturn(sessionId);
    }
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
