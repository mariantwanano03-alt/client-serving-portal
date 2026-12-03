-- ============================================================================
-- Client Serving Portal — SLA gate follows any sister-system handoff
-- ============================================================================
-- Aligns the database-level development gate with the portal rule: any document
-- pulled from the sister system satisfies the signed-SLA prerequisite. Declined,
-- cancelled or replaced handoffs still block development. No data is changed.

create or replace function public.development_readiness_satisfied(p_project_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_requirements boolean := false;
  v_commercial boolean := false;
  v_sla boolean := false;
  v_financial boolean := false;
begin
  select exists (
    select 1
    from documents
    where project_id = p_project_id
      and status = 'approved'
      and (
        type ilike '%requirement%'
        or upper(coalesce(type, '')) in ('PRD', 'SRS')
      )
  ) into v_requirements;

  select exists (
    select 1
    from documents
    where project_id = p_project_id
      and status = 'approved'
      and (type ilike '%quotation%' or type ilike '%proposal%')
  ) into v_commercial;

  with latest_external as (
    select
      sd.*,
      regexp_replace(lower(trim(coalesce(sd.external_status, ''))), '[\s-]+', '_', 'g') as status_key
    from signed_documents sd
    where sd.project_id = p_project_id
    order by
      coalesce(sd.external_pulled_at, sd.updated_at, sd.created_at) desc,
      coalesce(sd.updated_at, sd.created_at) desc
    limit 1
  )
  select count(*) > 0
     and bool_and(
       status_key not in (
         'declined', 'decline', 'client_declined', 'rejected',
         'cancelled', 'canceled', 'replaced', 'invalidated',
         'superseded', 'void', 'voided', 'expired'
       )
     )
  into v_sla
  from latest_external;

  with active_deposits as (
    select *
    from pts_deposit_overview
    where project_id = p_project_id
      and upper(coalesce(requirement_status, 'ACTIVE')) not in ('CANCELLED', 'VOID')
  ),
  purchase_orders_for_project as (
    select *
    from purchase_orders
    where project_id = p_project_id
  )
  select
    coalesce(bool_and(
      (
        lower(coalesce(status, '')) in ('confirmed', 'closed', 'paid', 'completed')
        or coalesce(outstanding_cents, 0) <= 0
      )
      and coalesce(awaiting_confirmation, false) = false
    ), true)
    and (
      not exists (select 1 from purchase_orders_for_project)
      or exists (
        select 1
        from purchase_orders_for_project
        where coalesce(amount, 0) > 0
      )
    )
  into v_financial
  from active_deposits;

  return v_requirements and v_commercial and v_sla and v_financial;
end;
$$;

-- Trusted server code only, as before.
revoke all on function public.development_readiness_satisfied(uuid) from public, anon, authenticated;
grant execute on function public.development_readiness_satisfied(uuid) to service_role;
