-- Cancel a started ad view that was closed or failed before completion.
-- No coins are credited. The account can start a new ad right away.

create or replace function public.ac_cancel_ad(p_view_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_view public.ac_ad_views;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;
  select * into v_view from public.ac_ad_views where id = p_view_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  if v_view.user_id <> auth.uid() then
    raise exception 'forbidden';
  end if;
  if v_view.status = 'started' then
    update public.ac_ad_views set status = 'expired' where id = p_view_id;
    return jsonb_build_object('ok', true, 'status', 'expired');
  end if;
  return jsonb_build_object('ok', false, 'error', 'invalid_status', 'status', v_view.status);
end;
$$;

revoke all on function public.ac_cancel_ad(uuid) from public, anon, authenticated;
grant execute on function public.ac_cancel_ad(uuid) to authenticated;
