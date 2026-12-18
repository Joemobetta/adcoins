// AdCoins: sign in / sign up page.
(function () {
  const AC = window.AC;
  const $ = function (id) { return document.getElementById(id); };
  let mode = "signin";

  function msg(text, kind) {
    const el = $("form-msg");
    if (!text) { el.className = "note hide"; el.textContent = ""; return; }
    el.className = "note " + (kind || "info");
    el.textContent = text;
  }

  function setMode(next) {
    mode = next === "signup" ? "signup" : "signin";
    document.querySelectorAll("[data-mode]").forEach(function (b) {
      b.classList.toggle("active", b.getAttribute("data-mode") === mode);
    });
    $("name-field").classList.toggle("hide", mode !== "signup");
    $("submit-btn").textContent = mode === "signup" ? "Create account" : "Sign in";
    $("title").textContent = mode === "signup" ? "Create your AdCoins account" : "Welcome back";
    $("sub").textContent = mode === "signup" ? "Free to join. Watch ads when you want." : "Sign in to watch ads and check your coins.";
    msg("");
  }

  function nextUrl() {
    const p = new URLSearchParams(location.search);
    return AC.safeNext(p.get("next"), "/app.html");
  }

  async function onSubmit(e) {
    e.preventDefault();
    const email = $("email").value.trim();
    const password = $("password").value;
    const name = $("name").value.trim();
    if (!email || !password) { msg("Enter your email and password.", "err"); return; }
    if (password.length < 6) { msg("Password must be at least 6 characters.", "err"); return; }
    const btn = $("submit-btn");
    btn.disabled = true;
    msg("");
    try {
      if (mode === "signup") {
        const res = await AC.sb.auth.signUp({
          email: email,
          password: password,
          options: {
            data: { full_name: name || email.split("@")[0] },
            emailRedirectTo: location.origin + nextUrl(),
          },
        });
        if (res.error) throw res.error;
        if (res.data && res.data.session) {
          location.replace(nextUrl());
          return;
        }
        setMode("signin");
        $("email").value = email;
        msg("Check your email for a confirmation link (or sign in if you already have an account).", "ok");
      } else {
        const res = await AC.sb.auth.signInWithPassword({ email: email, password: password });
        if (res.error) throw res.error;
        location.replace(nextUrl());
        return;
      }
    } catch (err) {
      let m = String((err && err.message) || "Something went wrong");
      if (m.toLowerCase().includes("invalid login")) m = "Wrong email or password.";
      if (m.toLowerCase().includes("already registered")) m = "That email already has an account. Sign in instead.";
      if (m.toLowerCase().includes("email not confirmed")) m = "Confirm your email first. Check your inbox for the link.";
      if (m.toLowerCase().includes("failed to fetch")) m = "Network error. Check your connection and try again.";
      msg(m, "err");
    } finally {
      btn.disabled = false;
    }
  }

  async function onGoogle() {
    msg("");
    try {
      const res = await AC.sb.auth.signInWithOAuth({
        provider: "google",
        options: { redirectTo: location.origin + nextUrl() },
      });
      if (res.error) throw res.error;
    } catch (err) {
      msg("Google sign-in is not available right now. Use email and password.", "err");
    }
  }

  async function init() {
    const p = new URLSearchParams(location.search);
    // Errors that Supabase sends back in the URL hash (for example OAuth errors)
    if (location.hash && location.hash.includes("error")) {
      const hp = new URLSearchParams(location.hash.slice(1));
      if (hp.get("error_description")) msg(hp.get("error_description").replace(/\+/g, " "), "err");
    }
    setMode(p.get("mode") === "signup" ? "signup" : "signin");
    $("form").addEventListener("submit", onSubmit);
    $("google-btn").addEventListener("click", onGoogle);
    document.querySelectorAll("[data-mode]").forEach(function (b) {
      b.addEventListener("click", function () { setMode(b.getAttribute("data-mode")); });
    });
    // Already signed in? Go straight to the app.
    if (await AC.session()) location.replace(nextUrl());
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
