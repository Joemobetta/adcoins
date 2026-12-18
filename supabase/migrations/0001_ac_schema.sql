-- AdCoins schema. Every object is prefixed ac_ and lives in its own namespace
-- so the shared Supabase project's other tables are never touched.
-- Rerunnable: safe to apply again.

-- ---------------------------------------------------------------------------
-- Configuration: the single place for all coin / limit numbers.
-- Change values here (or via UPDATE ac_config SET ... WHERE id = 1).
-- ---------------------------------------------------------------------------
create table if not exists public.ac_config (
  id int primary key default 1 check (id = 1),
  -- economics
  usd_per_ad_view_cents int not null default 2,
  free_share_percent int not null default 25,
  premium_share_percent int not null default 50,
  coins_per_ad_free int not null default 50,
  coins_per_ad_premium int not null default 100,
  coins_per_dollar int not null default 100,
  premium_price_cents int not null default 500,
  -- limits and timing
  daily_ad_cap int not null default 30,
  ad_cooldown_seconds int not null default 15,
  ad_session_seconds int not null default 600,
  hold_days int not null default 7,
  payout_min_cents int not null default 500,
  -- ad provider: 'test' (clearly labeled test screen), 'adsense', or 'gam'
  ad_provider text not null default 'test',
  test_ads_enabled boolean not null default true,
  -- fraud thresholds
  flag_min_seconds int not null default 8,
  flag_max_ads_per_hour int not null default 12,
  updated_at timestamptz not null default now()
);
insert into public.ac_config (id) values (1) on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- Admins (add more admin emails here)
-- ---------------------------------------------------------------------------
create table if not exists public.ac_admins (
  email text primary key,
  created_at timestamptz not null default now()
);
insert into public.ac_admins (email) values ('joseph@joemobetta.com') on conflict (email) do nothing;

-- ---------------------------------------------------------------------------
-- Profiles
-- ---------------------------------------------------------------------------
create table if not exists public.ac_profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text,
  display_name text,
  is_premium boolean not null default false,
  premium_since timestamptz,
  flagged boolean not null default false,
  flag_reasons text[] not null default '{}',
  last_ip text,
  last_user_agent text,
  last_device_id text,
  last_seen_at timestamptz,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Ad views (one rewarded ad attempt). Partial unique index enforces one
-- active watch per account at a time.
-- ---------------------------------------------------------------------------
create table if not exists public.ac_ad_views (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null,
  status text not null default 'started' check (status in ('started','completed','expired')),
  started_at timestamptz not null default now(),
  completed_at timestamptz,
  expires_at timestamptz not null default now() + interval '10 minutes',
  coins_awarded int,
  ip text,
  user_agent text,
  device_id text,
  verification jsonb,
  ssv_txn_id text,
  created_at timestamptz not null default now()
);
create unique index if not exists ac_ad_views_one_active on public.ac_ad_views (user_id) where status = 'started';
create unique index if not exists ac_ad_views_ssv_txn on public.ac_ad_views (ssv_txn_id) where ssv_txn_id is not null;
create index if not exists ac_ad_views_user_completed on public.ac_ad_views (user_id, completed_at desc);

-- ---------------------------------------------------------------------------
-- Coin ledger. Coins become cashable at available_at (created_at + hold_days).
-- ---------------------------------------------------------------------------
create table if not exists public.ac_coin_ledger (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  coins int not null,
  kind text not null default 'ad_reward' check (kind in ('ad_reward','bonus','adjustment')),
  ad_view_id uuid references public.ac_ad_views(id) on delete set null,
  description text,
  created_at timestamptz not null default now(),
  available_at timestamptz not null default now()
);
create unique index if not exists ac_coin_ledger_ad_view_unique on public.ac_coin_ledger (ad_view_id) where ad_view_id is not null;
create index if not exists ac_coin_ledger_user on public.ac_coin_ledger (user_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Premium upgrades (one-time $5 Stripe Checkout payment)
-- ---------------------------------------------------------------------------
create table if not exists public.ac_upgrades (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null default 'stripe',
  stripe_session_id text unique,
  stripe_payment_intent text,
  amount_cents int not null,
  currency text not null default 'usd',
  status text not null default 'pending' check (status in ('pending','paid','failed','refunded')),
  created_at timestamptz not null default now(),
  paid_at timestamptz
);
create index if not exists ac_upgrades_user on public.ac_upgrades (user_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Payout requests. No money moves automatically.
-- One open request (pending or approved) per user.
-- ---------------------------------------------------------------------------
create table if not exists public.ac_payout_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  coins int not null check (coins > 0),
  amount_cents int not null check (amount_cents > 0),
  method text not null check (method in ('paypal','venmo','cashapp')),
  payout_email text not null,
  note text,
  status text not null default 'pending' check (status in ('pending','approved','paid','rejected')),
  admin_note text,
  created_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by text,
  paid_at timestamptz
);
create unique index if not exists ac_payout_one_open on public.ac_payout_requests (user_id) where status in ('pending','approved');
create index if not exists ac_payout_requests_status on public.ac_payout_requests (status, created_at desc);

-- ---------------------------------------------------------------------------
-- Fraud / security event log
-- ---------------------------------------------------------------------------
create table if not exists public.ac_security_log (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete set null,
  event text not null,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists ac_security_log_created on public.ac_security_log (created_at desc);

-- ---------------------------------------------------------------------------
-- Profile creation trigger for new auth users
-- ---------------------------------------------------------------------------
create or replace function public.ac_handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.ac_profiles (id, email, display_name)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'name', split_part(coalesce(new.email, ''), '@', 1))
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists ac_on_auth_user_created on auth.users;
create trigger ac_on_auth_user_created
  after insert on auth.users
  for each row execute function public.ac_handle_new_user();

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
create or replace function public.ac_is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.ac_admins a
    where lower(a.email) = lower(coalesce(auth.jwt()->>'email', ''))
  );
$$;

create or replace function public.ac_ensure_profile()
returns public.ac_profiles
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_profile public.ac_profiles;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  select * into v_profile from public.ac_profiles where id = v_uid;
  if not found then
    insert into public.ac_profiles (id, email, display_name)
    select u.id, u.email,
           coalesce(u.raw_user_meta_data->>'full_name', u.raw_user_meta_data->>'name', split_part(coalesce(u.email, ''), '@', 1))
    from auth.users u where u.id = v_uid
    on conflict (id) do nothing;
    select * into v_profile from public.ac_profiles where id = v_uid;
  end if;
  return v_profile;
end;
$$;

create or replace function public.ac_utc_day_start()
returns timestamptz
language sql
stable
as $$
  select (date_trunc('day', now() at time zone 'UTC') at time zone 'UTC');
$$;

-- ---------------------------------------------------------------------------
-- Public config (read by the app)
-- ---------------------------------------------------------------------------
create or replace function public.ac_get_config()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'usd_per_ad_view_cents', usd_per_ad_view_cents,
    'free_share_percent', free_share_percent,
    'premium_share_percent', premium_share_percent,
    'coins_per_ad_free', coins_per_ad_free,
    'coins_per_ad_premium', coins_per_ad_premium,
    'coins_per_dollar', coins_per_dollar,
    'premium_price_cents', premium_price_cents,
    'daily_ad_cap', daily_ad_cap,
    'ad_cooldown_seconds', ad_cooldown_seconds,
    'ad_session_seconds', ad_session_seconds,
    'hold_days', hold_days,
    'payout_min_cents', payout_min_cents,
    'ad_provider', ad_provider,
    'test_ads_enabled', test_ads_enabled,
    'flag_min_seconds', flag_min_seconds,
    'flag_max_ads_per_hour', flag_max_ads_per_hour
  )
  from public.ac_config where id = 1;
$$;

-- ---------------------------------------------------------------------------
-- Current user snapshot for the app
-- ---------------------------------------------------------------------------
create or replace function public.ac_get_me()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_cfg public.ac_config;
  v_profile public.ac_profiles;
  v_total int;
  v_matured int;
  v_reserved int;
  v_pending int;
  v_paid int;
  v_ads_today int;
  v_last timestamptz;
  v_cooldown int;
  v_active jsonb;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  select * into v_cfg from public.ac_config where id = 1;
  v_profile := public.ac_ensure_profile();

  select coalesce(sum(coins), 0) into v_total from public.ac_coin_ledger where user_id = v_uid;
  select coalesce(sum(coins), 0) into v_matured from public.ac_coin_ledger where user_id = v_uid and available_at <= now();
  select coalesce(sum(coins), 0) into v_reserved from public.ac_payout_requests where user_id = v_uid and status in ('pending','approved','paid');
  select coalesce(sum(coins), 0) into v_pending from public.ac_payout_requests where user_id = v_uid and status in ('pending','approved');
  select coalesce(sum(coins), 0) into v_paid from public.ac_payout_requests where user_id = v_uid and status = 'paid';
  select count(*) into v_ads_today from public.ac_ad_views
    where user_id = v_uid and status = 'completed' and completed_at >= public.ac_utc_day_start();
  select max(completed_at) into v_last from public.ac_ad_views where user_id = v_uid and status = 'completed';
  if v_last is null then
    v_cooldown := 0;
  else
    v_cooldown := greatest(0, ceil(v_cfg.ad_cooldown_seconds - extract(epoch from (now() - v_last))))::int;
  end if;

  select jsonb_build_object('id', id, 'started_at', started_at, 'expires_at', expires_at, 'provider', provider)
    into v_active
    from public.ac_ad_views
    where user_id = v_uid and status = 'started' and expires_at > now()
    limit 1;

  return jsonb_build_object(
    'profile', jsonb_build_object(
      'id', v_profile.id,
      'email', v_profile.email,
      'display_name', v_profile.display_name,
      'is_premium', v_profile.is_premium,
      'premium_since', v_profile.premium_since,
      'flagged', v_profile.flagged,
      'flag_reasons', to_jsonb(v_profile.flag_reasons),
      'created_at', v_profile.created_at
    ),
    'is_admin', public.ac_is_admin(),
    'coins_per_ad', case when v_profile.is_premium then v_cfg.coins_per_ad_premium else v_cfg.coins_per_ad_free end,
    'coins_per_ad_free', v_cfg.coins_per_ad_free,
    'coins_per_ad_premium', v_cfg.coins_per_ad_premium,
    'coins_per_dollar', v_cfg.coins_per_dollar,
    'balance', v_total,
    'held', greatest(v_total - v_matured, 0),
    'cashable', greatest(v_matured - v_reserved, 0),
    'pending_payout_coins', v_pending,
    'paid_out_coins', v_paid,
    'ads_today', v_ads_today,
    'daily_ad_cap', v_cfg.daily_ad_cap,
    'cooldown_seconds', v_cooldown,
    'active_view', v_active,
    'hold_days', v_cfg.hold_days,
    'payout_min_cents', v_cfg.payout_min_cents,
    'premium_price_cents', v_cfg.premium_price_cents,
    'ad_provider', v_cfg.ad_provider,
    'test_ads_enabled', v_cfg.test_ads_enabled,
    'usd_per_ad_view_cents', v_cfg.usd_per_ad_view_cents,
    'free_share_percent', v_cfg.free_share_percent,
    'premium_share_percent', v_cfg.premium_share_percent,
    'flag_max_ads_per_hour', v_cfg.flag_max_ads_per_hour
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Start a rewarded ad. Enforces daily cap, cooldown and one active watch.
-- Called through the ac-ad-start edge function so the IP is recorded.
-- ---------------------------------------------------------------------------
create or replace function public.ac_start_ad(
  p_device_id text default null,
  p_ip text default null,
  p_user_agent text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_cfg public.ac_config;
  v_profile public.ac_profiles;
  v_active uuid;
  v_count int;
  v_last timestamptz;
  v_retry numeric;
  v_hour_count int;
  v_view_id uuid;
  v_premium boolean;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  select * into v_cfg from public.ac_config where id = 1;
  v_profile := public.ac_ensure_profile();
  -- Serialize starts for this account.
  select * into v_profile from public.ac_profiles where id = v_uid for update;

  -- Expire abandoned sessions.
  update public.ac_ad_views
    set status = 'expired'
    where user_id = v_uid and status = 'started' and expires_at <= now();

  -- One watch at a time per account.
  select id into v_active from public.ac_ad_views where user_id = v_uid and status = 'started' limit 1;
  if v_active is not null then
    return jsonb_build_object('ok', false, 'error', 'already_active', 'view_id', v_active);
  end if;

  -- Daily cap (UTC day).
  select count(*) into v_count from public.ac_ad_views
    where user_id = v_uid and status = 'completed' and completed_at >= public.ac_utc_day_start();
  if v_count >= v_cfg.daily_ad_cap then
    return jsonb_build_object('ok', false, 'error', 'daily_cap', 'daily_ad_cap', v_cfg.daily_ad_cap, 'ads_today', v_count);
  end if;

  -- Cooldown between completed ads.
  select max(completed_at) into v_last from public.ac_ad_views where user_id = v_uid and status = 'completed';
  if v_last is not null and extract(epoch from (now() - v_last)) < v_cfg.ad_cooldown_seconds then
    v_retry := ceil(v_cfg.ad_cooldown_seconds - extract(epoch from (now() - v_last)));
    return jsonb_build_object('ok', false, 'error', 'cooldown', 'retry_after', v_retry::int);
  end if;

  -- Fraud hints: IP change and unusual hourly volume.
  if p_ip is not null and length(p_ip) > 0 and v_profile.last_ip is not null and v_profile.last_ip <> p_ip then
    insert into public.ac_security_log (user_id, event, detail)
      values (v_uid, 'ip_change', jsonb_build_object('old_ip', v_profile.last_ip, 'new_ip', p_ip));
  end if;

  select count(*) into v_hour_count from public.ac_ad_views
    where user_id = v_uid and status = 'completed' and completed_at > now() - interval '1 hour';
  if v_hour_count >= v_cfg.flag_max_ads_per_hour then
    update public.ac_profiles
      set flagged = true,
          flag_reasons = (select array_agg(distinct r) from unnest(flag_reasons || array['high_hourly_volume']) r)
      where id = v_uid;
    insert into public.ac_security_log (user_id, event, detail)
      values (v_uid, 'high_hourly_volume', jsonb_build_object('ads_last_hour', v_hour_count, 'limit', v_cfg.flag_max_ads_per_hour));
  end if;

  insert into public.ac_ad_views (user_id, provider, expires_at, ip, user_agent, device_id)
  values (
    v_uid,
    v_cfg.ad_provider,
    now() + make_interval(secs => v_cfg.ad_session_seconds),
    nullif(left(coalesce(p_ip, ''), 64), ''),
    nullif(left(coalesce(p_user_agent, ''), 300), ''),
    nullif(left(coalesce(p_device_id, ''), 64), '')
  )
  returning id into v_view_id;

  v_premium := v_profile.is_premium;
  return jsonb_build_object(
    'ok', true,
    'view_id', v_view_id,
    'provider', v_cfg.ad_provider,
    'test_ads_enabled', v_cfg.test_ads_enabled,
    'coins_preview', case when v_premium then v_cfg.coins_per_ad_premium else v_cfg.coins_per_ad_free end,
    'expires_at', now() + make_interval(secs => v_cfg.ad_session_seconds),
    'ads_today', v_count,
    'daily_ad_cap', v_cfg.daily_ad_cap
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Complete a rewarded ad and credit coins.
-- * Normal (non-verified) completion is allowed ONLY for the view owner AND
--   only while the test provider is active (ad_provider = 'test' and
--   test_ads_enabled = true). Real ad networks must complete through
--   server-side verification, which calls this function with
--   p_verified = true as service_role.
-- ---------------------------------------------------------------------------
create or replace function public.ac_complete_ad(
  p_view_id uuid,
  p_proof jsonb default '{}'::jsonb,
  p_verified boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cfg public.ac_config;
  v_view public.ac_ad_views;
  v_profile public.ac_profiles;
  v_coins int;
  v_ledger uuid;
  v_elapsed numeric;
  v_txn text;
  v_available_at timestamptz;
begin
  select * into v_cfg from public.ac_config where id = 1;
  select * into v_view from public.ac_ad_views where id = p_view_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;

  if p_verified then
    if coalesce(auth.jwt()->>'role', '') <> 'service_role' then
      raise exception 'forbidden';
    end if;
  else
    if auth.uid() is null or auth.uid() <> v_view.user_id then
      raise exception 'forbidden';
    end if;
    if not v_cfg.test_ads_enabled or v_cfg.ad_provider <> 'test' or v_view.provider <> 'test' then
      return jsonb_build_object('ok', false, 'error', 'verification_required');
    end if;
  end if;

  if v_view.status = 'completed' then
    return jsonb_build_object('ok', false, 'error', 'already_completed', 'coins_awarded', v_view.coins_awarded);
  end if;
  if v_view.status <> 'started' then
    return jsonb_build_object('ok', false, 'error', 'invalid_status', 'status', v_view.status);
  end if;
  if v_view.expires_at <= now() then
    update public.ac_ad_views set status = 'expired' where id = v_view.id;
    return jsonb_build_object('ok', false, 'error', 'view_expired');
  end if;

  v_txn := nullif(coalesce(p_proof->>'transaction_id', ''), '');
  if p_verified then
    if v_txn is null then
      return jsonb_build_object('ok', false, 'error', 'missing_transaction_id');
    end if;
    if exists (select 1 from public.ac_ad_views where ssv_txn_id = v_txn) then
      return jsonb_build_object('ok', false, 'error', 'duplicate_transaction');
    end if;
  end if;

  select * into v_profile from public.ac_profiles where id = v_view.user_id for update;
  if not found then
    v_profile := public.ac_ensure_profile();
  end if;

  -- Fraud guard: completion faster than flag_min_seconds is flagged.
  v_elapsed := extract(epoch from (now() - v_view.started_at));
  if v_elapsed < v_cfg.flag_min_seconds then
    update public.ac_profiles
      set flagged = true,
          flag_reasons = (select array_agg(distinct r) from unnest(flag_reasons || array['ad_completed_too_fast']) r)
      where id = v_view.user_id;
    insert into public.ac_security_log (user_id, event, detail)
      values (v_view.user_id, 'ad_completed_too_fast', jsonb_build_object('view_id', v_view.id, 'seconds', round(v_elapsed, 2)));
  end if;

  v_coins := case when v_profile.is_premium then v_cfg.coins_per_ad_premium else v_cfg.coins_per_ad_free end;
  v_available_at := now() + make_interval(days => v_cfg.hold_days);

  update public.ac_ad_views
    set status = 'completed',
        completed_at = now(),
        coins_awarded = v_coins,
        verification = coalesce(p_proof, '{}'::jsonb),
        ssv_txn_id = case when p_verified then v_txn else ssv_txn_id end
    where id = v_view.id;

  insert into public.ac_coin_ledger (user_id, coins, kind, ad_view_id, description, available_at)
  values (v_view.user_id, v_coins, 'ad_reward', v_view.id, 'Rewarded ad completed', v_available_at)
  returning id into v_ledger;

  update public.ac_profiles
    set last_ip = coalesce(v_view.ip, last_ip),
        last_user_agent = coalesce(v_view.user_agent, last_user_agent),
        last_device_id = coalesce(v_view.device_id, last_device_id),
        last_seen_at = now()
    where id = v_view.user_id;

  return jsonb_build_object(
    'ok', true,
    'view_id', v_view.id,
    'coins_awarded', v_coins,
    'is_premium', v_profile.is_premium,
    'available_at', v_available_at,
    'ledger_id', v_ledger
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Request a payout of the full cashable balance (hold-matured coins minus
-- open/paid payouts). No money moves here.
-- ---------------------------------------------------------------------------
create or replace function public.ac_request_payout(
  p_method text,
  p_payout_email text,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_cfg public.ac_config;
  v_open uuid;
  v_matured int;
  v_reserved int;
  v_cashable int;
  v_amount int;
  v_id uuid;
  v_email text;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  select * into v_cfg from public.ac_config where id = 1;
  perform public.ac_ensure_profile();
  perform 1 from public.ac_profiles where id = v_uid for update;

  if p_method is null or p_method not in ('paypal','venmo','cashapp') then
    return jsonb_build_object('ok', false, 'error', 'invalid_method');
  end if;
  v_email := btrim(coalesce(p_payout_email, ''));
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or length(v_email) > 200 then
    return jsonb_build_object('ok', false, 'error', 'invalid_payout_email');
  end if;

  select id into v_open from public.ac_payout_requests where user_id = v_uid and status in ('pending','approved') limit 1;
  if v_open is not null then
    return jsonb_build_object('ok', false, 'error', 'payout_pending', 'request_id', v_open);
  end if;

  select coalesce(sum(coins), 0) into v_matured from public.ac_coin_ledger where user_id = v_uid and available_at <= now();
  select coalesce(sum(coins), 0) into v_reserved from public.ac_payout_requests where user_id = v_uid and status in ('pending','approved','paid');
  v_cashable := greatest(v_matured - v_reserved, 0);
  v_amount := floor(v_cashable * 100.0 / v_cfg.coins_per_dollar)::int;

  if v_cashable <= 0 or v_amount < v_cfg.payout_min_cents then
    return jsonb_build_object(
      'ok', false, 'error', 'below_minimum',
      'cashable_coins', v_cashable,
      'cashable_cents', v_amount,
      'minimum_cents', v_cfg.payout_min_cents
    );
  end if;

  insert into public.ac_payout_requests (user_id, coins, amount_cents, method, payout_email, note)
  values (v_uid, v_cashable, v_amount, p_method, v_email, nullif(left(coalesce(p_note, ''), 500), ''))
  returning id into v_id;

  return jsonb_build_object('ok', true, 'request_id', v_id, 'coins', v_cashable, 'amount_cents', v_amount, 'status', 'pending');
end;
$$;

-- ---------------------------------------------------------------------------
-- Apply a paid upgrade (called by the Stripe edge functions as service_role)
-- ---------------------------------------------------------------------------
create or replace function public.ac_apply_upgrade(
  p_user_id uuid,
  p_session_id text,
  p_amount_cents int,
  p_source text default 'stripe'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_existing public.ac_upgrades;
  v_id uuid;
begin
  if coalesce(auth.jwt()->>'role', '') <> 'service_role' then
    raise exception 'forbidden';
  end if;
  if p_user_id is null or p_session_id is null then
    return jsonb_build_object('ok', false, 'error', 'missing_fields');
  end if;

  insert into public.ac_profiles (id, email, display_name)
    select u.id, u.email, split_part(coalesce(u.email, ''), '@', 1) from auth.users u where u.id = p_user_id
    on conflict (id) do nothing;

  select * into v_existing from public.ac_upgrades where stripe_session_id = p_session_id;
  if found and v_existing.user_id <> p_user_id then
    return jsonb_build_object('ok', false, 'error', 'session_user_mismatch');
  end if;

  insert into public.ac_upgrades (user_id, provider, stripe_session_id, amount_cents, status, paid_at)
  values (p_user_id, p_source, p_session_id, greatest(coalesce(p_amount_cents, 0), 0), 'paid', now())
  on conflict (stripe_session_id) do update
    set status = 'paid', paid_at = coalesce(public.ac_upgrades.paid_at, now())
  returning id into v_id;

  update public.ac_profiles
    set is_premium = true, premium_since = coalesce(premium_since, now())
    where id = p_user_id;

  return jsonb_build_object('ok', true, 'upgrade_id', v_id, 'is_premium', true);
end;
$$;

-- ---------------------------------------------------------------------------
-- Admin: overview and payout decisions
-- ---------------------------------------------------------------------------
create or replace function public.ac_admin_overview()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cfg public.ac_config;
  v_day timestamptz := public.ac_utc_day_start();
  v_result jsonb;
begin
  if not public.ac_is_admin() then
    raise exception 'forbidden';
  end if;
  select * into v_cfg from public.ac_config where id = 1;

  select jsonb_build_object(
    'config', to_jsonb(v_cfg),
    'stats', jsonb_build_object(
      'total_users', (select count(*) from public.ac_profiles),
      'premium_users', (select count(*) from public.ac_profiles where is_premium),
      'flagged_users', (select count(*) from public.ac_profiles where flagged),
      'ads_completed_total', (select count(*) from public.ac_ad_views where status = 'completed'),
      'ads_today', (select count(*) from public.ac_ad_views where status = 'completed' and completed_at >= v_day),
      'coins_issued', (select coalesce(sum(coins), 0) from public.ac_coin_ledger),
      'coins_held', (select coalesce(sum(coins), 0) from public.ac_coin_ledger where available_at > now()),
      'payouts_pending_count', (select count(*) from public.ac_payout_requests where status in ('pending','approved')),
      'payouts_pending_cents', (select coalesce(sum(amount_cents), 0) from public.ac_payout_requests where status in ('pending','approved')),
      'payouts_paid_cents', (select coalesce(sum(amount_cents), 0) from public.ac_payout_requests where status = 'paid'),
      'revenue_estimate_cents', (select count(*) * v_cfg.usd_per_ad_view_cents from public.ac_ad_views where status = 'completed'),
      'payout_liability_cents', (select floor(coalesce(sum(coins), 0) * 100.0 / v_cfg.coins_per_dollar)::int from public.ac_coin_ledger)
    ),
    'users', (
      select coalesce(jsonb_agg(to_jsonb(u) order by u.created_at desc), '[]'::jsonb) from (
        select p.id, p.email, p.display_name, p.is_premium, p.premium_since, p.flagged, p.flag_reasons,
               p.created_at, p.last_seen_at, p.last_ip, p.last_user_agent, p.last_device_id,
               coalesce(b.total, 0)::int as balance,
               coalesce(b.held, 0)::int as held,
               greatest(coalesce(b.matured, 0) - coalesce(r.reserved, 0), 0)::int as cashable,
               coalesce(a.ads_total, 0)::int as ads_total,
               coalesce(a.ads_today, 0)::int as ads_today
        from public.ac_profiles p
        left join lateral (
          select sum(coins) total,
                 sum(coins) filter (where available_at > now()) held,
                 sum(coins) filter (where available_at <= now()) matured
          from public.ac_coin_ledger l where l.user_id = p.id
        ) b on true
        left join lateral (
          select sum(coins) reserved from public.ac_payout_requests q
          where q.user_id = p.id and q.status in ('pending','approved','paid')
        ) r on true
        left join lateral (
          select count(*) filter (where v.status = 'completed') ads_total,
                 count(*) filter (where v.status = 'completed' and v.completed_at >= v_day) ads_today
          from public.ac_ad_views v where v.user_id = p.id
        ) a on true
        order by p.created_at desc
        limit 500
      ) u
    ),
    'payouts', (
      select coalesce(jsonb_agg(to_jsonb(q) order by q.created_at desc), '[]'::jsonb) from (
        select pr.*, p.email as user_email
        from public.ac_payout_requests pr
        left join public.ac_profiles p on p.id = pr.user_id
        order by pr.created_at desc
        limit 300
      ) q
    ),
    'recent_ads', (
      select coalesce(jsonb_agg(to_jsonb(v) order by v.started_at desc), '[]'::jsonb) from (
        select av.id, av.user_id, p.email as user_email, av.provider, av.status, av.started_at,
               av.completed_at, av.coins_awarded, av.ip, av.device_id
        from public.ac_ad_views av
        left join public.ac_profiles p on p.id = av.user_id
        order by av.started_at desc
        limit 100
      ) v
    ),
    'security_log', (
      select coalesce(jsonb_agg(to_jsonb(s) order by s.created_at desc), '[]'::jsonb) from (
        select * from public.ac_security_log order by created_at desc limit 100
      ) s
    )
  ) into v_result;

  return v_result;
end;
$$;

create or replace function public.ac_admin_set_payout_status(
  p_id uuid,
  p_status text,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_req public.ac_payout_requests;
  v_email text := coalesce(auth.jwt()->>'email', '');
begin
  if not public.ac_is_admin() then
    raise exception 'forbidden';
  end if;
  select * into v_req from public.ac_payout_requests where id = p_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;

  if p_status = 'approved' and v_req.status = 'pending' then
    update public.ac_payout_requests
      set status = 'approved', reviewed_at = now(), reviewed_by = v_email,
          admin_note = coalesce(nullif(left(coalesce(p_note, ''), 500), ''), admin_note)
      where id = p_id;
  elsif p_status = 'paid' and v_req.status in ('pending','approved') then
    update public.ac_payout_requests
      set status = 'paid', reviewed_at = coalesce(reviewed_at, now()), reviewed_by = v_email, paid_at = now(),
          admin_note = coalesce(nullif(left(coalesce(p_note, ''), 500), ''), admin_note)
      where id = p_id;
  elsif p_status = 'rejected' and v_req.status in ('pending','approved') then
    update public.ac_payout_requests
      set status = 'rejected', reviewed_at = now(), reviewed_by = v_email,
          admin_note = coalesce(nullif(left(coalesce(p_note, ''), 500), ''), admin_note)
      where id = p_id;
  else
    return jsonb_build_object('ok', false, 'error', 'invalid_transition', 'from', v_req.status, 'to', p_status);
  end if;

  select * into v_req from public.ac_payout_requests where id = p_id;
  return jsonb_build_object('ok', true, 'request', to_jsonb(v_req));
end;
$$;

-- ---------------------------------------------------------------------------
-- Row level security: users can read only their own rows.
-- Admin access goes through the security definer functions above.
-- ---------------------------------------------------------------------------
alter table public.ac_config enable row level security;
alter table public.ac_admins enable row level security;
alter table public.ac_profiles enable row level security;
alter table public.ac_ad_views enable row level security;
alter table public.ac_coin_ledger enable row level security;
alter table public.ac_upgrades enable row level security;
alter table public.ac_payout_requests enable row level security;
alter table public.ac_security_log enable row level security;

drop policy if exists ac_profiles_select_own on public.ac_profiles;
create policy ac_profiles_select_own on public.ac_profiles for select to authenticated using (id = auth.uid());

drop policy if exists ac_ad_views_select_own on public.ac_ad_views;
create policy ac_ad_views_select_own on public.ac_ad_views for select to authenticated using (user_id = auth.uid());

drop policy if exists ac_coin_ledger_select_own on public.ac_coin_ledger;
create policy ac_coin_ledger_select_own on public.ac_coin_ledger for select to authenticated using (user_id = auth.uid());

drop policy if exists ac_upgrades_select_own on public.ac_upgrades;
create policy ac_upgrades_select_own on public.ac_upgrades for select to authenticated using (user_id = auth.uid());

drop policy if exists ac_payout_requests_select_own on public.ac_payout_requests;
create policy ac_payout_requests_select_own on public.ac_payout_requests for select to authenticated using (user_id = auth.uid());

-- Table privileges: clients only read their own rows through RLS.
revoke all on public.ac_config from anon, authenticated;
revoke all on public.ac_admins from anon, authenticated;
revoke all on public.ac_security_log from anon, authenticated;
revoke insert, update, delete, truncate on public.ac_profiles, public.ac_ad_views, public.ac_coin_ledger, public.ac_upgrades, public.ac_payout_requests from anon, authenticated;
grant select on public.ac_profiles, public.ac_ad_views, public.ac_coin_ledger, public.ac_upgrades, public.ac_payout_requests to authenticated;
revoke all on public.ac_profiles, public.ac_ad_views, public.ac_coin_ledger, public.ac_upgrades, public.ac_payout_requests from anon;

-- Function privileges.
revoke all on function public.ac_handle_new_user() from public, anon, authenticated;
revoke all on function public.ac_is_admin() from public, anon;
revoke all on function public.ac_ensure_profile() from public, anon, authenticated;
revoke all on function public.ac_utc_day_start() from public, anon, authenticated;
revoke all on function public.ac_get_config() from public, anon, authenticated;
revoke all on function public.ac_get_me() from public, anon, authenticated;
revoke all on function public.ac_start_ad(text, text, text) from public, anon, authenticated;
revoke all on function public.ac_complete_ad(uuid, jsonb, boolean) from public, anon, authenticated;
revoke all on function public.ac_request_payout(text, text, text) from public, anon, authenticated;
revoke all on function public.ac_apply_upgrade(uuid, text, int, text) from public, anon, authenticated;
revoke all on function public.ac_admin_overview() from public, anon, authenticated;
revoke all on function public.ac_admin_set_payout_status(uuid, text, text) from public, anon, authenticated;

grant execute on function public.ac_get_config() to anon, authenticated;
grant execute on function public.ac_get_me() to authenticated;
grant execute on function public.ac_start_ad(text, text, text) to authenticated;
grant execute on function public.ac_complete_ad(uuid, jsonb, boolean) to authenticated;
grant execute on function public.ac_request_payout(text, text, text) to authenticated;
grant execute on function public.ac_is_admin() to authenticated;
grant execute on function public.ac_admin_overview() to authenticated;
grant execute on function public.ac_admin_set_payout_status(uuid, text, text) to authenticated;
grant execute on function public.ac_apply_upgrade(uuid, text, int, text) to service_role;
