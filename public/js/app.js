// AdCoins shared client helpers.
(function () {
  const cfg = window.ADCOINS_CONFIG;
  const sb = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
  });
  const AC = (window.AC = window.AC || {});
  AC.cfg = cfg;
  AC.sb = sb;

  AC.esc = function (s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  };
  AC.fmt = function (n) {
    return Number(n || 0).toLocaleString("en-US");
  };
  AC.usd = function (cents) {
    return "$" + (Number(cents || 0) / 100).toFixed(2);
  };
  AC.coinsUsd = function (coins, perDollar) {
    const d = Number(perDollar || 100);
    return "$" + (Number(coins || 0) / d).toFixed(2);
  };
  AC.coinsToCents = function (coins, perDollar) {
    const d = Number(perDollar || 100);
    return Math.floor((Number(coins || 0) * 100) / d);
  };
  AC.fmtDate = function (iso) {
    if (!iso) return "";
    const d = new Date(iso);
    return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) +
      " " + d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  };

  let toastTimer = null;
  AC.toast = function (msg, kind) {
    let el = document.getElementById("ac-toast");
    if (!el) {
      el = document.createElement("div");
      el.id = "ac-toast";
      el.setAttribute("role", "status");
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.className = "show " + (kind || "");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.className = ""; }, 4200);
  };

  AC.deviceId = function () {
    let id = null;
    try { id = localStorage.getItem("ac_device_id"); } catch (e) { /* private mode */ }
    if (!id) {
      id = (window.crypto && crypto.randomUUID)
        ? crypto.randomUUID()
        : "dev-" + Date.now() + "-" + Math.random().toString(36).slice(2, 12);
      try { localStorage.setItem("ac_device_id", id); } catch (e) { /* ignore */ }
    }
    return id;
  };

  // Only allow same-site relative redirects.
  AC.safeNext = function (next, fallback) {
    const fb = fallback || "/app.html";
    if (typeof next !== "string") return fb;
    if (!next.startsWith("/") || next.startsWith("//") || next.includes("\\")) return fb;
    return next;
  };

  AC.session = async function () {
    const res = await sb.auth.getSession();
    return res && res.data ? res.data.session : null;
  };

  AC.requireAuth = async function () {
    const session = await AC.session();
    if (!session) {
      const here = location.pathname + location.search + location.hash;
      location.replace("/login.html?next=" + encodeURIComponent(here));
      return null;
    }
    return session;
  };

  AC.rpc = async function (name, args) {
    const res = await sb.rpc(name, args || {});
    if (res.error) {
      const err = new Error(res.error.message || "request_failed");
      err.code = res.error.code;
      throw err;
    }
    return res.data;
  };

  // Call a Supabase Edge Function with the signed-in user's access token.
  AC.callFn = async function (name, body) {
    const session = await AC.session();
    if (!session) throw new Error("not_authenticated");
    const headers = {
      "Content-Type": "application/json",
      apikey: cfg.SUPABASE_KEY,
      Authorization: "Bearer " + session.access_token,
    };
    const res = await fetch(cfg.SUPABASE_URL + "/functions/v1/" + name, {
      method: "POST",
      headers: headers,
      body: JSON.stringify(body || {}),
    });
    let data = null;
    try { data = await res.json(); } catch (e) { data = null; }
    return { ok: res.ok, status: res.status, data: data };
  };

  AC.me = function () { return AC.rpc("ac_get_me"); };

  AC.signOut = async function () {
    try { await sb.auth.signOut(); } catch (e) { /* ignore */ }
    location.href = "/";
  };

  AC.tabbar = function (active) {
    const items = [
      ["watch", "/app.html", "&#9654;", "Watch"],
      ["wallet", "/wallet.html", "&#9670;", "Wallet"],
      ["upgrade", "/upgrade.html", "&#9733;", "Upgrade"],
      ["payout", "/payout.html", "&#36;", "Cash out"],
    ];
    return '<nav class="tabbar" aria-label="Main">' + items.map(function (it) {
      return '<a href="' + it[1] + '" class="' + (it[0] === active ? "active" : "") + '">' +
        '<span class="ic">' + it[2] + '</span><span>' + it[3] + "</span></a>";
    }).join("") + "</nav>";
  };
  AC.mountTabbar = function (active) {
    const el = document.getElementById("tabbar");
    if (el) el.innerHTML = AC.tabbar(active);
  };

  AC.errorText = function (err) {
    const msg = String((err && err.message) || err || "Something went wrong");
    if (msg.includes("not_authenticated")) return "Please sign in first.";
    if (msg.includes("forbidden")) return "You do not have access to that.";
    if (msg.includes("Failed to fetch") || msg.includes("NetworkError")) return "Network error. Check your connection and try again.";
    return msg;
  };

  // PWA: service worker + install prompt
  AC.installSW = function () {
    if ("serviceWorker" in navigator) {
      window.addEventListener("load", function () {
        navigator.serviceWorker.register("/sw.js").catch(function () { /* ignore */ });
      });
    }
  };
  let deferredPrompt = null;
  window.addEventListener("beforeinstallprompt", function (e) {
    e.preventDefault();
    deferredPrompt = e;
    document.querySelectorAll("[data-install]").forEach(function (b) { b.classList.remove("hide"); });
  });
  window.addEventListener("appinstalled", function () {
    document.querySelectorAll("[data-install]").forEach(function (b) { b.classList.add("hide"); });
  });
  AC.promptInstall = async function () {
    if (!deferredPrompt) return;
    deferredPrompt.prompt();
    try { await deferredPrompt.userChoice; } catch (e) { /* ignore */ }
    deferredPrompt = null;
  };
  document.addEventListener("click", function (e) {
    const t = e.target && e.target.closest ? e.target.closest("[data-install]") : null;
    if (t) { e.preventDefault(); AC.promptInstall(); }
  });

  AC.installSW();
})();
