// AdCoins: Payout request page.
(function () {
  const AC = window.AC;
  const $ = function (id) { return document.getElementById(id); };
  let me = null;
  let history = [];

  const METHOD_LABEL = { paypal: "PayPal", venmo: "Venmo", cashapp: "Cash App" };
  const PLACEHOLDER = {
    paypal: "you@example.com",
    venmo: "Phone number, email or @username",
    cashapp: "Cashtag ($name), phone or email",
  };

  function msg(text, kind) {
    const el = $("payout-msg");
    if (!text) { el.className = "note hide"; el.textContent = ""; return; }
    el.className = "note " + (kind || "info");
    el.textContent = text;
  }

  function pill(status) {
    const label = { pending: "Pending review", approved: "Approved", paid: "Paid", rejected: "Rejected" }[status] || status;
    const cls = { pending: "blue", approved: "gold", paid: "green", rejected: "red" }[status] || "";
    return '<span class="pill ' + cls + '">' + label + "</span>";
  }

  function render() {
    const perDollar = me.coins_per_dollar;
    const cashableCents = AC.coinsToCents(me.cashable, perDollar);
    const open = history.find(function (p) { return p.status === "pending" || p.status === "approved"; });

    $("cashable-usd").textContent = AC.usd(cashableCents);
    $("cashable-coins").textContent = AC.fmt(me.cashable) + " coins ready";
    $("min-label").textContent = AC.usd(me.payout_min_cents);
    $("hold-label").textContent = String(me.hold_days);

    const openEl = $("open-request");
    if (open) {
      openEl.classList.remove("hide");
      openEl.innerHTML = "<strong>Open request:</strong> " + AC.usd(open.amount_cents) + " to " + AC.esc(open.payout_email) +
        " (" + (METHOD_LABEL[open.method] || open.method) + ") · " + pill(open.status) +
        '<div class="tiny" style="margin-top:6px">Requested ' + AC.fmtDate(open.created_at) + ". You can make a new request after this one is paid or rejected.</div>";
    } else {
      openEl.classList.add("hide");
    }

    const btn = $("request-btn");
    if (open) {
      btn.disabled = true;
      btn.textContent = "Payout request open";
    } else if (cashableCents < me.payout_min_cents) {
      btn.disabled = true;
      btn.textContent = "Need " + AC.usd(me.payout_min_cents) + " to cash out (" + AC.usd(cashableCents) + " ready)";
    } else {
      btn.disabled = false;
      btn.textContent = "Request payout of " + AC.usd(cashableCents) + " (" + AC.fmt(me.cashable) + " coins)";
    }

    const list = $("payout-list");
    if (history.length === 0) {
      list.innerHTML = '<div class="list-item"><div><div class="li-title">No payout requests yet</div><div class="li-sub">When your cashable balance reaches ' + AC.usd(me.payout_min_cents) + ', request it here.</div></div></div>';
      return;
    }
    list.innerHTML = history.map(function (p) {
      return '<div class="list-item"><div><div class="li-title">' + AC.usd(p.amount_cents) + " · " + (METHOD_LABEL[p.method] || p.method) +
        '</div><div class="li-sub">' + AC.esc(p.payout_email) + " · " + AC.fmt(p.coins) + " coins · " + AC.fmtDate(p.created_at) +
        (p.admin_note ? "<br>Note: " + AC.esc(p.admin_note) : "") +
        '</div></div><div class="li-amt">' + pill(p.status) + "</div></div>";
    }).join("");
  }

  async function loadHistory() {
    const res = await AC.sb.from("ac_payout_requests")
      .select("id,coins,amount_cents,method,payout_email,note,status,admin_note,created_at,reviewed_at,paid_at")
      .order("created_at", { ascending: false }).limit(50);
    if (res.error) throw res.error;
    history = res.data || [];
  }

  async function refresh() {
    me = await AC.me();
    await loadHistory();
    render();
  }

  function syncMethodLabel() {
    const m = $("method").value;
    $("email-label").textContent = (METHOD_LABEL[m] || "Payout") + (m === "paypal" ? " email" : " account");
    $("payout_email").placeholder = PLACEHOLDER[m] || "";
  }

  async function onSubmit(e) {
    e.preventDefault();
    const method = $("method").value;
    const email = $("payout_email").value.trim();
    const note = $("note").value.trim();
    msg("");
    if (!email) { msg("Enter where the money should go.", "err"); return; }
    if (method === "paypal" && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      msg("Enter a valid PayPal email address.", "err");
      return;
    }
    const btn = $("request-btn");
    btn.disabled = true;
    try {
      const res = await AC.rpc("ac_request_payout", { p_method: method, p_payout_email: email, p_note: note || null });
      if (res && res.ok) {
        msg("Payout request sent for " + AC.usd(res.amount_cents) + ". A person will review it. You can track the status below.", "ok");
        $("note").value = "";
        await refresh();
      } else {
        const map = {
          below_minimum: "You need at least " + AC.usd(me.payout_min_cents) + " cashable to request a payout.",
          payout_pending: "You already have a payout request open. Wait for it to be paid or rejected.",
          invalid_payout_email: "That payout address does not look right. Check it and try again.",
          invalid_method: "Pick PayPal, Venmo or Cash App.",
        };
        msg(map[res && res.error] || "Could not send the request. Please try again.", "err");
        await refresh();
      }
    } catch (err) {
      msg(AC.errorText(err), "err");
      await refresh();
    }
  }

  async function init() {
    const session = await AC.requireAuth();
    if (!session) return;
    AC.mountTabbar("payout");
    $("signout-btn").addEventListener("click", function (e) { e.preventDefault(); AC.signOut(); });
    $("method").addEventListener("change", syncMethodLabel);
    $("payout-form").addEventListener("submit", onSubmit);
    syncMethodLabel();
    try {
      await refresh();
    } catch (e) {
      msg(AC.errorText(e), "err");
    }
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
