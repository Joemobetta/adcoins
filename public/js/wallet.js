// AdCoins: Wallet page (balances + coin and payout history).
(function () {
  const AC = window.AC;
  const $ = function (id) { return document.getElementById(id); };
  let me = null;

  function render() {
    const perDollar = me.coins_per_dollar;
    $("w-total").textContent = AC.fmt(me.balance);
    $("w-total-usd").textContent = AC.coinsUsd(me.balance, perDollar);
    $("w-held").textContent = AC.fmt(me.held) + " coins";
    $("w-held-sub").textContent = "held " + me.hold_days + " days from each ad";
    $("w-cashable").textContent = AC.coinsUsd(me.cashable, perDollar);
    $("w-cashable-sub").textContent = AC.fmt(me.cashable) + " coins ready";
    $("w-pending").textContent = AC.fmt(me.pending_payout_coins) + " coins";
    $("w-pending-sub").textContent = "waiting on a payout request";
    $("w-paid").textContent = AC.coinsUsd(me.paid_out_coins, perDollar);
    $("w-paid-sub").textContent = "paid out so far";
    const minCoins = Math.ceil(me.payout_min_cents * perDollar / 100);
    $("w-progress").style.width = Math.max(0, Math.min(100, (me.cashable / minCoins) * 100)) + "%";
    $("w-progress-text").textContent = AC.coinsUsd(me.cashable, perDollar) + " of " + AC.usd(me.payout_min_cents) +
      " cash-out minimum · " + AC.fmt(Math.max(0, minCoins - me.cashable)) + " coins to go";
    $("w-payout-link").classList.toggle("hide", !(AC.coinsToCents(me.cashable, perDollar) >= me.payout_min_cents));
  }

  function payoutLabel(status) {
    return { pending: "Pending review", approved: "Approved", paid: "Paid", rejected: "Rejected" };
  }
  function payoutPill(status) {
    const cls = { pending: "blue", approved: "gold", paid: "green", rejected: "red" }[status] || "";
    return '<span class="pill ' + cls + '">' + (payoutLabel(status) || status) + "</span>";
  }

  async function loadHistory() {
    const sb = AC.sb;
    const [ledgerRes, payoutRes] = await Promise.all([
      sb.from("ac_coin_ledger").select("id,coins,kind,description,created_at,available_at,ad_view_id").order("created_at", { ascending: false }).limit(150),
      sb.from("ac_payout_requests").select("id,coins,amount_cents,method,payout_email,status,created_at,paid_at,admin_note").order("created_at", { ascending: false }).limit(50),
    ]);
    if (ledgerRes.error) throw ledgerRes.error;
    if (payoutRes.error) throw payoutRes.error;

    const items = [];
    (ledgerRes.data || []).forEach(function (l) {
      const held = l.available_at && new Date(l.available_at) > new Date();
      items.push({
        at: l.created_at,
        title: l.description || "Coins",
        sub: (held ? "Unlocks " + AC.fmtDate(l.available_at) : "Cashable") + " · " + AC.fmtDate(l.created_at),
        coins: l.coins,
        cls: "plus",
        right: "+" + AC.fmt(l.coins),
      });
    });
    (payoutRes.data || []).forEach(function (p) {
      const taken = p.status === "pending" || p.status === "approved" || p.status === "paid";
      const method = { paypal: "PayPal", venmo: "Venmo", cashapp: "Cash App" }[p.method] || p.method;
      items.push({
        at: p.created_at,
        title: "Payout request · " + method + " · " + AC.usd(p.amount_cents),
        sub: AC.esc(p.payout_email) + " · " + AC.fmtDate(p.created_at) + (p.paid_at ? " · paid " + AC.fmtDate(p.paid_at) : ""),
        coins: taken ? -p.coins : 0,
        cls: taken ? "minus" : "",
        right: (taken ? "−" : "") + AC.fmt(p.coins) + " coins " + payoutPill(p.status),
      });
    });
    items.sort(function (a, b) { return new Date(b.at) - new Date(a.at); });

    const list = $("history-list");
    if (items.length === 0) {
      list.innerHTML = '<div class="list-item"><div><div class="li-title">No history yet</div><div class="li-sub">Watch your first ad to start earning coins.</div></div></div>';
      return;
    }
    list.innerHTML = items.map(function (it) {
      return '<div class="list-item"><div><div class="li-title">' + AC.esc(it.title) + '</div><div class="li-sub">' + it.sub +
        '</div></div><div class="li-amt ' + it.cls + '">' + it.right + "</div></div>";
    }).join("");
  }

  async function init() {
    const session = await AC.requireAuth();
    if (!session) return;
    AC.mountTabbar("wallet");
    $("signout-btn").addEventListener("click", function (e) { e.preventDefault(); AC.signOut(); });
    // Hide admin link unless admin
    try {
      me = await AC.me();
      render();
      if (me.is_admin) $("admin-link").classList.remove("hide");
      await loadHistory();
    } catch (e) {
      AC.toast(AC.errorText(e), "err");
    }
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
