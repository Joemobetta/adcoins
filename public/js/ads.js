// AdCoins ad provider modules (plug-and-play).
//
// Interface: each provider is a function that takes { viewId, testAdsEnabled }
// and returns a Promise:
//   { completed: true }   the ad network says the user finished the ad
//   { completed: false }  the user closed or skipped the ad
// and throws on a setup or load error.
//
// The view id comes from the server (ac-ad-start). Coins are credited by the
// server only after completion is reported. For real networks, coins are
// credited by the server-side verification (SSV) callback (ac-ad-ssv), not by
// anything the browser sends.
(function () {
  const AC = window.AC;
  const providers = {};

  // ---------------------------------------------------------------------
  // TEST PROVIDER: a clearly labeled fake ad. No advertiser, no revenue.
  // Used until a real ad network is connected (ac_config.ad_provider = 'test').
  // ---------------------------------------------------------------------
  providers.test = function startTestAd(opts) {
    const seconds = Math.max(5, Number((opts && opts.seconds) || 15));
    return new Promise(function (resolve) {
      const back = document.createElement("div");
      back.className = "modal-back";
      back.id = "ad-modal";
      back.innerHTML =
        '<div class="modal" role="dialog" aria-modal="true" aria-label="Test ad">' +
          '<div class="test-banner">TEST AD &middot; NO REAL AD &middot; NO AD REVENUE</div>' +
          '<div class="ad-stage"><div>' +
            '<div class="big">Rewarded video slot</div>' +
            '<div class="muted small" style="margin-top:6px">A real video ad will play here after an ad network approves this app.</div>' +
          "</div></div>" +
          '<div class="center" style="margin-bottom:12px">' +
            '<div class="count-ring" id="ad-count">' + seconds + "</div>" +
            '<div class="muted small">seconds until this test ad is complete</div>' +
          "</div>" +
          '<div class="progress" style="margin-bottom:14px"><span id="ad-bar" style="width:0%"></span></div>' +
          '<button class="btn btn-ghost" id="ad-skip" type="button" disabled>Close early (no coins)</button>' +
        "</div>";
      document.body.appendChild(back);
      const countEl = back.querySelector("#ad-count");
      const barEl = back.querySelector("#ad-bar");
      const skipBtn = back.querySelector("#ad-skip");
      const start = Date.now();
      let timer = null;
      let done = false;

      function finish(completed) {
        if (done) return;
        done = true;
        clearInterval(timer);
        back.remove();
        resolve({ completed: completed });
      }

      skipBtn.addEventListener("click", function () { finish(false); });
      back.addEventListener("click", function (e) {
        if (e.target === back && !skipBtn.disabled) finish(false);
      });

      timer = setInterval(function () {
        const elapsed = (Date.now() - start) / 1000;
        const left = Math.max(0, Math.ceil(seconds - elapsed));
        countEl.textContent = String(left);
        barEl.style.width = Math.min(100, (elapsed / seconds) * 100) + "%";
        skipBtn.disabled = elapsed < 3;
        if (elapsed >= seconds) finish(true);
      }, 200);
    });
  };

  // ---------------------------------------------------------------------
  // REAL NETWORKS: plug in after approval (see README).
  // Set ac_config.ad_provider to 'adsense' or 'gam' and replace the stub
  // below with the network's rewarded web ad SDK call. Pass the AdCoins
  // viewId as the network's custom data / SSV custom_data value so the
  // ac-ad-ssv function can match Google's signed callback to this view.
  // ---------------------------------------------------------------------
  providers.adsense = function startAdSenseRewarded() {
    return Promise.reject(new Error("adsense_not_configured"));
  };
  providers.gam = function startGamRewarded() {
    return Promise.reject(new Error("gam_not_configured"));
  };

  AC.providers = providers;
})();
