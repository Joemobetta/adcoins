// AdCoins: Watch page (balance, progress to cash out, rewarded ad button).
(function () {
  const AC = window.AC;
  let me = null;
  let busy = false;
  let cooldownTick = null;

  const $ = function (id) { return document.getElementById(id); };

  function providerLabel(p) {
    if (p === "test") return "Test ad (no real ad yet)";
    if (p === "adsense") return "Google AdSense rewarded ad";
    if (p === "gam") return "Google Ad Manager rewarded ad";
    return p || "Rewarded ad";
  }

  function render() {
    if (!me) return;
    const perDollar = me.coins_per_dollar;
    const minCoins = Math.ceil(me.payout_min_cents * perDollar / 100);
    const progress = Math.max(0, Math.min(100, (me.cashable / minCoins) * 100));
    const totalProgress = Math.max(0, Math.min(100, (me.balance / minCoins) * 100));

    $("balance-num").textContent = AC.fmt(me.balance);
    $("balance-usd").textContent = "= " + AC.coinsUsd(me.balance, perDollar) + " in coins";
    $("coins-per-ad").textContent = "+" + AC.fmt(me.coins_per_ad) + " coins per ad";
    $("per-ad-usd").textContent = AC.coinsUsd(me.coins_per_ad, perDollar);
    $("plan-pill").textContent = me.profile.is_premium ? "PREMIUM · 2x" : "FREE";
    $("plan-pill").className = "pill " + (me.profile.is_premium ? "gold" : "blue");

    $("cashable-num").textContent = AC.coinsUsd(me.cashable, perDollar);
    $("progress-bar").style.width = progress + "%";
    $("progress-text").textContent = AC.coinsUsd(me.cashable, perDollar) + " of " + AC.usd(me.payout_min_cents) + " ready to cash out";
    $("total-progress-bar").style.width = totalProgress + "%";
    $("total-progress-text").textContent = AC.fmt(me.balance) + " of " + AC.fmt(minCoins) + " coins (held " + me.hold_days + " days)";

    $("ads-today").textContent = me.ads_today + " / " + me.daily_ad_cap;
    $("ads-bar").style.width = Math.min(100, (me.ads_today / me.daily_ad_cap) * 100) + "%";

    $("provider-label").textContent = providerLabel(me.ad_provider);
    const isTest = me.ad_provider === "test";
    $("test-banner").classList.toggle("hide", !isTest);
    $("live-banner").classList.toggle("hide", isTest);

    if (me.profile.is_premium) {
      $("premium-note").classList.add("hide");
    } else {
      $("premium-note").classList.remove("hide");
      $("upgrade-pitch").textContent = "Upgrade for $5 once and get +" + AC.fmt(me.coins_per_ad_premium) + " coins per ad forever.";
    }

    renderButton();
    if (me.cooldown_seconds > 0) startCooldown(me.cooldown_seconds);
  }

  function renderButton() {
    const btn = $("watch-btn");
    const hint = $("watch-hint");
    if (!me) return;
    const capReached = me.ads_today >= me.daily_ad_cap;
    const isTest = me.ad_provider === "test";
    if (busy) {
      btn.disabled = true;
      btn.textContent = "Starting ad…";
      hint.textContent = "";
      return;
    }
    if (capReached) {
      btn.disabled = true;
      btn.textContent = "Daily limit reached";
      hint.textContent = "You watched all " + me.daily_ad_cap + " ads for today (UTC). Come back tomorrow.";
    } else if (me.cooldown_seconds > 0) {
      btn.disabled = true;
      btn.textContent = "Next ad in " + me.cooldown_seconds + "s";
      hint.textContent = "Short pause between ads keeps views honest.";
    } else if (isTest && !me.test_ads_enabled) {
      btn.disabled = true;
      btn.textContent = "Ads not available";
      hint.textContent = "Test ads are off and no real ad network is connected yet.";
    } else {
      btn.disabled = false;
      btn.textContent = (isTest ? "Watch test ad" : "Watch ad") + " · +" + AC.fmt(me.coins_per_ad) + " coins";
      hint.textContent = "One ad at a time. Coins are added only after the ad finishes.";
    }
  }

  function startCooldown(secs) {
    clearInterval(cooldownTick);
    let left = secs;
    cooldownTick = setInterval(function () {
      left -= 1;
      if (left <= 0) {
        clearInterval(cooldownTick);
        load();
        return;
      }
      if (me) {
        me.cooldown_seconds = left;
        renderButton();
      }
    }, 1000);
  }

  async function load() {
    try {
      me = await AC.me();
      render();
    } catch (e) {
      if (String(e.message).includes("not_authenticated")) {
        location.replace("/login.html?next=%2Fapp.html");
        return;
      }
      AC.toast(AC.errorText(e), "err");
    }
  }

  function providerErrorText(provider, err) {
    const m = String((err && err.message) || "");
    if (m.includes("_not_configured") || m.includes("script_missing")) {
      return "Real ads are not connected yet. The owner needs to add an ad network publisher ID first.";
    }
    return "The ad could not load. No coins were added. Please try again.";
  }

  async function runProvider(viewId, provider) {
    const mod = AC.providers[provider];
    if (!mod) {
      await AC.rpc("ac_cancel_ad", { p_view_id: viewId }).catch(function () {});
      AC.toast("This ad provider is not set up yet.", "err");
      return;
    }
    if (provider === "test" && !me.test_ads_enabled) {
      await AC.rpc("ac_cancel_ad", { p_view_id: viewId }).catch(function () {});
      AC.toast("Test ads are turned off. Real ads are not connected yet.", "err");
      return;
    }

    let result = null;
    try {
      result = await mod({ viewId: viewId, testAdsEnabled: !!me.test_ads_enabled });
    } catch (e) {
      await AC.rpc("ac_cancel_ad", { p_view_id: viewId }).catch(function () {});
      AC.toast(providerErrorText(provider, e), "err");
      return;
    }

    if (!result || !result.completed) {
      await AC.rpc("ac_cancel_ad", { p_view_id: viewId }).catch(function () {});
      AC.toast("Ad closed early. No coins were added.", "err");
      return;
    }

    // Test provider: the browser reports completion to the server. The server
    // accepts this only while the test provider is active.
    if (provider === "test") {
      try {
        const done = await AC.rpc("ac_complete_ad", {
          p_view_id: viewId,
          p_proof: { source: "test", reported_at: new Date().toISOString() },
        });
        if (done && done.ok) {
          AC.toast("+" + AC.fmt(done.coins_awarded) + " coins added. They unlock for cash in " + me.hold_days + " days.", "ok");
        } else {
          const map = {
            already_completed: "This ad was already credited.",
            view_expired: "This ad session expired before it finished. Try again.",
            verification_required: "Coins for this ad must be confirmed by the ad network.",
            invalid_status: "This ad session is no longer active.",
          };
          AC.toast(map[done && done.error] || "Could not add coins. Please try again.", "err");
        }
      } catch (e) {
        AC.toast(AC.errorText(e), "err");
      }
    } else {
      // Real provider: the ad network's signed SSV callback credits coins.
      AC.toast("Ad finished. Coins are added as soon as the ad network confirms.", "ok");
      for (let i = 0; i < 6; i++) {
        await new Promise(function (r) { setTimeout(r, 2500); });
        const fresh = await AC.me().catch(function () { return null; });
        if (fresh && fresh.ads_today > me.ads_today) break;
      }
    }
  }

  async function onWatch() {
    if (busy || !me) return;
    busy = true;
    clearInterval(cooldownTick);
    renderButton();
    try {
      const res = await AC.callFn("ac-ad-start", { device_id: AC.deviceId() });
      const data = res.data || {};
      if (!res.ok) {
        AC.toast(data.message || "Could not start the ad. Please sign in again.", "err");
        busy = false;
        await load();
        return;
      }
      if (!data.ok) {
        if (data.error === "already_active") {
          // A previous ad session is still open (for example after a reload).
          await runProvider(data.view_id, me.ad_provider);
        } else if (data.error === "cooldown") {
          AC.toast("Wait " + data.retry_after + "s before the next ad.", "err");
        } else if (data.error === "daily_cap") {
          AC.toast("Daily limit reached. You watched " + data.daily_ad_cap + " ads today (UTC).", "err");
        } else {
          AC.toast("Could not start the ad (" + (data.error || "unknown") + ").", "err");
        }
        busy = false;
        await load();
        return;
      }
      busy = false;
      renderButton();
      await runProvider(data.view_id, data.provider || me.ad_provider, data);
    } catch (e) {
      busy = false;
      AC.toast(AC.errorText(e), "err");
    }
    busy = false;
    await load();
  }

  async function init() {
    const session = await AC.requireAuth();
    if (!session) return;
    AC.mountTabbar("watch");
    $("signout-btn").addEventListener("click", function (e) { e.preventDefault(); AC.signOut(); });
    $("watch-btn").addEventListener("click", onWatch);
    load();
    // Refresh when the tab becomes visible again.
    document.addEventListener("visibilitychange", function () {
      if (!document.hidden && !busy) load();
    });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
