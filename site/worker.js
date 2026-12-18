// AdCoins static site worker: serves the files in public/ as-is.
// The app talks to Supabase and Stripe directly from the browser; this worker
// only hands out the static PWA files (and Cloudflare applies public/_headers).
export default {
  async fetch(request, env) {
    return env.ASSETS.fetch(request);
  },
};
