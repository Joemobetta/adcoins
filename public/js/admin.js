// AdCoins: Admin panel (/admin). Only emails in ac_admins can load data.
(function () {
  const AC = window.AC;
  const $ = function (id) { return document.getElementById(id); };
  const esc = AC.esc;
  let overview = null;

  function loginMsg(text, kind) {
    const el = $("login-msg");
    if (!text) { el.className = "note hide"; el.textContent = ""; return; }
    el.className = "note " + (kind || "err");
    el.textContent = text;
  }

  function view(name) {
    $("login-view").classList.toggle("hide", name !== "login");
    $("denied-view").classList.toggle("hide", name !== "denied");
    $("panel-view").classList.toggle("hide", name !== "panel");
  }

  function pill(text, kind) {
    return '<span class="pill ' + (kind || "") + '">' + esc(text) + "</span>";
  }

  function payoutActions(p) {
    const btns = [];
    if (p.status === "pending") {
      btns.push('<button class="btn btn-green btn-sm" data-payout="' + p.id + '" data-status="approved" type="button">Approve</button>');
      btns.push('<button class="btn btn-gold btn-sm" data-payout="' + p.id + '" data-status="paid" type="button">Mark paid</button>');
      btns.push('<button class="btn btn-danger btn-sm" data-payout="' + p.id + '" data-status="rejected" type="button">Reject</button>');
    } else if (p.status === "approved") {
      btns.push('<button class="btn btn-gold btn-sm" data-payout="' + p.id + '" data-status="paid" type="button">Mark paid</button>');
      btns.push('<button class="btn btn-danger btn-sm" data-payout="' + p.id + '" data-status="rejected" type="button">Reject</button>');
    } else {
      btns.push('<span class="tiny muted">' + esc(p.reviewed_by || "") + "</span>");
    }
    return '<div class="admin-table-actions">' + btns.join("") + "</div>";
  }

  function render() {
    const o = overview;
    const s = o.stats;
    const cfg = o.config;

    // Economics check: does one free ad cost more in coins than it earns?
    const payoutPerFreeAdCents = (cfg.coins_per_ad_free * 100) / cfg.coins_per_dollar;
    const payoutPerPremiumAdCents = (cfg.coins_per_ad_premium * 100) / cfg.coins_per_dollar;
    const w = $("econ-warning");
    if (payoutPerFreeAdCents > cfg.usd_per_ad_view_cents) {
      w.classList.remove("hide");
      w.innerHTML = "<strong>Check your coin math before paying real money.</strong> One free ad pays out " +
        AC.usd(payoutPerFreeAdCents) + " in coins (" + AC.fmt(cfg.coins_per_ad_free) + " coins ÷ " + AC.fmt(cfg.coins_per_dollar) +
        " coins per $1), and one Premium ad pays " + AC.usd(payoutPerPremiumAdCents) + ", while ad revenue is about " +
        AC.usd(cfg.usd_per_ad_view_cents) + " per view. Total coins issued so far would cost " + AC.usd(s.payout_liability_cents) +
        " against about " + AC.usd(s.revenue_estimate_cents) + " of ad revenue. Lower <code>coins_per_ad_free</code> / <code>coins_per_ad_premium</code> in <code>ac_config</code> (for example 1 and 2 at 100 coins = $1), or raise <code>coins_per_dollar</code>, before enabling real payouts.";
    } else {
      w.classList.add("hide");
    }

    const kpis = [
      ["Users", AC.fmt(s.total_users)],
      ["Premium users", AC.fmt(s.premium_users)],
      ["Flagged users", AC.fmt(s.flagged_users)],
      ["Ads completed (all time)", AC.fmt(s.ads_completed_total)],
      ["Ads completed today", AC.fmt(s.ads_today)],
      ["Coins issued", AC.fmt(s.coins_issued)],
      ["Coins on hold", AC.fmt(s.coins_held)],
      ["Payout liability (coins)", AC.usd(s.payout_liability_cents)],
      ["Est. ad revenue", AC.usd(s.revenue_estimate_cents)],
      ["Payouts waiting", s.payouts_pending_count + " · " + AC.usd(s.payouts_pending_cents)],
      ["Payouts paid", AC.usd(s.payouts_paid_cents)],
    ];
    $("kpis").innerHTML = kpis.map(function (k) {
      return '<div class="stat"><div class="label">' + esc(k[0]) + '</div><div class="value">' + esc(k[1]) + "</div></div>";
    }).join("");

    // Payouts
    $("payout-count").textContent = s.payouts_pending_count + " open";
    const payouts = o.payouts || [];
    $("payouts-body").innerHTML = payouts.length === 0
      ? '<tr><td colspan="6" class="muted">No payout requests yet.</td></tr>'
      : payouts.map(function (p) {
          const cls = { pending: "blue", approved: "gold", paid: "green", rejected: "red" }[p.status] || "";
          const method = { paypal: "PayPal", venmo: "Venmo", cashapp: "Cash App" }[p.method] || p.method;
          return "<tr><td>" + esc(AC.fmtDate(p.created_at)) + "</td><td>" + esc(p.user_email || p.user_id) +
            "</td><td>" + esc(method) + "<br><strong>" + esc(p.payout_email) + "</strong>" + (p.note ? '<div class="tiny muted">Note: ' + esc(p.note) + "</div>" : "") +
            '</td><td class="num">' + AC.usd(p.amount_cents) + '<div class="tiny muted">' + AC.fmt(p.coins) + " coins</div>" +
            "</td><td>" + pill(p.status, cls) + (p.admin_note ? '<div class="tiny muted">' + esc(p.admin_note) + "</div>" : "") +
            "</td><td>" + payoutActions(p) + "</td></tr>";
        }).join("");

    // Users
    const users = o.users || [];
    $("users-body").innerHTML = users.length === 0
      ? '<tr><td colspan="9" class="muted">No users yet.</td></tr>'
      : users.map(function (u) {
          const flags = u.flagged ? pill("FLAGGED: " + (u.flag_reasons || []).join(", "), "red") : '<span class="muted tiny">none</span>';
          const hints = [u.last_ip ? "IP " + u.last_ip : "", u.last_device_id ? "device " + u.last_device_id : ""].filter(Boolean).join(" · ");
          return "<tr><td>" + esc(u.email || "") + (u.display_name ? '<div class="tiny muted">' + esc(u.display_name) + "</div>" : "") +
            '<div class="tiny muted">joined ' + esc(AC.fmtDate(u.created_at)) + "</div></td>" +
            '<td class="num">' + AC.fmt(u.balance) + "</td>" +
            '<td class="num">' + AC.fmt(u.held) + "</td>" +
            '<td class="num">' + AC.fmt(u.cashable) + "</td>" +
            '<td class="num">' + AC.fmt(u.ads_today) + "</td>" +
            '<td class="num">' + AC.fmt(u.ads_total) + "</td>" +
            "<td>" + (u.is_premium ? pill("PREMIUM", "gold") : pill("free")) + "</td>" +
            "<td>" + flags + "</td>" +
            '<td class="tiny">' + esc(u.last_seen_at ? AC.fmtDate(u.last_seen_at) : "never") + (hints ? "<br>" + esc(hints) : "") +
            (u.last_user_agent ? '<div class="muted" style="max-width:220px;word-break:break-word">' + esc(u.last_user_agent) + "</div>" : "") + "</td></tr>";
        }).join("");

    // Recent ads
    const ads = o.recent_ads || [];
    $("ads-body").innerHTML = ads.length === 0
      ? '<tr><td colspan="7" class="muted">No ad views yet.</td></tr>'
      : ads.map(function (a) {
          const cls = { completed: "green", started: "blue", expired: "" }[a.status] || "";
          return "<tr><td>" + esc(AC.fmtDate(a.started_at)) + "</td><td>" + esc(a.user_email || a.user_id) +
            "</td><td>" + esc(a.provider) + "</td><td>" + pill(a.status, cls) + "</td>" +
            '<td class="num">' + (a.coins_awarded != null ? AC.fmt(a.coins_awarded) : "—") + "</td>" +
            "<td>" + esc(a.ip || "—") + "</td><td>" + esc((a.device_id || "—").slice(0, 18)) + "</td></tr>";
        }).join("");

    // Security log
    const logs = o.security_log || [];
    $("security-body").innerHTML = logs.length === 0
      ? '<tr><td colspan="4" class="muted">No fraud hints logged.</td></tr>'
      : logs.map(function (l) {
          return "<tr><td>" + esc(AC.fmtDate(l.created_at)) + "</td><td>" + pill(l.event, "red") + "</td><td>" + esc(l.user_id || "—") +
            '</td><td class="tiny">' + esc(JSON.stringify(l.detail || {})) + "</td></tr>";
        }).join("");

    // Config
    $("config-body").innerHTML = Object.keys(cfg).sort().map(function (k) {
      return "<tr><td style=\"width:46%\"><code>" + esc(k) + "</code></td><td>" + esc(String(cfg[k])) + "</td></tr>";
    }).join("");
  }

  async function load() {
    try {
      overview = await AC.rpc("ac_admin_overview");
      render();
      view("panel");
    } catch (e) {
      if (String(e.message).includes("forbidden")) {
        view("denied");
      } else {
        AC.toast(AC.errorText(e), "err");
      }
    }
  }

  async function enter() {
    const session = await AC.session();
    if (!session) { view("login"); return; }
    let me = null;
    try { me = await AC.me(); } catch (e) { view("login"); return; }
    if (!me.is_admin) { view("denied"); return; }
    $("admin-who").textContent = me.profile.email || session.user.email || "";
    await load();
  }

  async function onLogin(e) {
    e.preventDefault();
    loginMsg("");
    const email = $("admin-email").value.trim();
    const password = $("admin-password").value;
    if (!email || !password) { loginMsg("Enter email and password."); return; }
    $("login-btn").disabled = true;
    try {
      const res = await AC.sb.auth.signInWithPassword({ email: email, password: password });
      if (res.error) throw res.error;
      $("admin-password").value = "";
      await enter();
    } catch (err) {
      loginMsg((err && err.message && err.message.toLowerCase().includes("invalid login")) ? "Wrong email or password." : AC.errorText(err));
    } finally {
      $("login-btn").disabled = false;
    }
  }

  async function onPayoutClick(e) {
    const btn = e.target.closest("[data-payout]");
    if (!btn) return;
    const id = btn.getAttribute("data-payout");
    const status = btn.getAttribute("data-status");
    let note = "";
    if (status === "rejected") {
      note = window.prompt("Reason for rejecting (shown to the user, optional):") || "";
    } else if (status === "paid") {
      note = window.prompt("Optional note (for example, PayPal transaction ID):") || "";
    }
    if (status === "paid" && !window.confirm("Mark this request as PAID? Do this only after you sent the money.")) return;
    btn.disabled = true;
    try {
      const res = await AC.rpc("ac_admin_set_payout_status", { p_id: id, p_status: status, p_note: note || null });
      if (res && res.ok) AC.toast("Request marked " + res.request.status + ".", "ok");
      else AC.toast("Could not update (" + (res && res.error) + ").", "err");
      await load();
    } catch (err) {
      AC.toast(AC.errorText(err), "err");
      btn.disabled = false;
    }
  }

  async function init() {
    $("login-form").addEventListener("submit", onLogin);
    $("refresh-btn").addEventListener("click", load);
    $("admin-signout").addEventListener("click", function () { AC.signOut(); });
    $("denied-signout").addEventListener("click", function () { AC.signOut(); });
    $("payouts-body").addEventListener("click", onPayoutClick);
    AC.sb.auth.onAuthStateChange(function (event) {
      if (event === "SIGNED_OUT") view("login");
    });
    await enter();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
