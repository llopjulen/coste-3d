/* EL PLAN: quién ha pagado
   La web se puede modificar en el navegador, así que lo que se cobra se comprueba AQUÍ.
   Cobra Polar; su webhook (supabase/functions/polar-webhook) escribe en subscriptions. */

/* Tabla subscriptions: el plan de cada taller, copiado de Polar. */
create table public.subscriptions (
    workspace_id uuid primary key references public.workspaces(id) on delete cascade, -- Una suscripción por taller
    provider text not null default 'polar' check (provider in ('polar')),      -- Quién cobra. Con check, por si algún día hay otro
    provider_customer_id text,                                                 -- El id del cliente en Polar: hace falta para abrir su portal de facturas
    provider_subscription_id text unique,                                      -- El id de la suscripción en Polar
    status text not null check (status in ('trialing', 'active', 'past_due', 'canceled', 'unpaid', 'incomplete', 'incomplete_expired')), -- Los estados que usa Polar, con sus nombres
    current_period_end timestamptz,                                            -- Hasta cuándo está pagado
    cancel_at_period_end boolean not null default false,                       -- Ha cancelado, pero lo ya pagado se respeta
    event_at timestamptz not null default '-infinity',                         -- Fecha del último aviso aplicado. Los webhooks pueden llegar desordenados
    updated_at timestamptz not null default now()
);

/* Tabla trials: cuándo empezó la prueba gratis de cada persona.
   Va por persona y no por taller: si no, crear un taller nuevo daría otra prueba. */
create table public.trials (
    owner_id uuid primary key references auth.users(id) on delete cascade,     -- Una fila por persona
    started_at timestamptz not null default now()                              -- El día que creó su primer taller
);

/* start_trial: al crear un taller, empieza la prueba de su dueño si no la había usado. */
create function public.start_trial() returns trigger
language plpgsql
security definer                                                               -- La web no puede escribir en trials, así que la función usa los permisos del dueño
set search_path = ''
as $$
begin
    insert into public.trials (owner_id) values (new.owner_id)
    on conflict (owner_id) do nothing;                                         -- Si ya tenía prueba, no se toca: no se reinicia
    return new;
end;
$$;

create trigger workspaces_start_trial
    after insert on public.workspaces                                          -- after: primero existe el taller, luego apunto la prueba
    for each row execute function public.start_trial();

/* has_plan: "¿este taller puede escribir en la nube?"
   Sí, si tiene la suscripción al día o si su dueño está en los 14 días de prueba. */
create function public.has_plan(p_workspace_id uuid) returns boolean
language sql
stable                                                                         -- Solo lee
security definer                                                               -- Lee subscriptions y trials sin pasar por RLS
set search_path = ''
as $$
    select exists (
        select 1 from public.subscriptions s
        where s.workspace_id = p_workspace_id
          and s.status in ('trialing', 'active', 'past_due')                   -- past_due: ha fallado un cobro y Polar lo está reintentando. No le corto aún
          and (s.current_period_end is null
               or s.current_period_end > now() - interval '7 days')            -- 7 días de margen, por si el aviso de renovación llega tarde
    ) or exists (
        select 1
        from public.workspaces w
        join public.trials t on t.owner_id = w.owner_id                        -- join: une cada taller con la prueba de su dueño
        where w.id = p_workspace_id
          and t.started_at > now() - interval '14 days'                        -- Los 14 días de prueba
    );
$$;

/* workspace_status: lo que la pantalla de cuenta necesita saber del plan, en una llamada. */
create function public.workspace_status(p_workspace_id uuid) returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
    v_sub public.subscriptions;                                                -- Una variable puede ser una fila entera de una tabla
    v_trial timestamptz;
begin
    if not public.is_member(p_workspace_id) then                               -- Como es definer, RLS no me protege: el permiso lo compruebo yo
        raise exception 'not a member' using errcode = '42501';                -- raise corta la función con un error. 42501 = sin permiso
    end if;
    select * into v_sub from public.subscriptions where workspace_id = p_workspace_id;
    select t.started_at + interval '14 days' into v_trial                      -- Fin de la prueba
      from public.workspaces w join public.trials t on t.owner_id = w.owner_id
     where w.id = p_workspace_id;
    return jsonb_build_object(                                                 -- Monta un JSON: clave, valor, clave, valor…
        'hasPlan', public.has_plan(p_workspace_id),
        'status', v_sub.status,
        'periodEnd', v_sub.current_period_end,
        'cancelAtPeriodEnd', coalesce(v_sub.cancel_at_period_end, false),      -- coalesce: el primer valor que no sea nulo
        'trialEndsAt', v_trial
    );
end;
$$;

/* apply_subscription: aplica un aviso de Polar. Solo la puede llamar el webhook.
   Es idempotente: recibir dos veces el mismo aviso deja lo mismo. */
create function public.apply_subscription(
    p_workspace_id uuid, p_customer text, p_subscription text, p_status text,
    p_period_end timestamptz, p_cancel boolean, p_event_at timestamptz
) returns void                                                                 -- void: no devuelve nada
language sql
security definer
set search_path = ''
as $$
    insert into public.subscriptions as s (workspace_id, provider_customer_id, provider_subscription_id, status, current_period_end, cancel_at_period_end, event_at)
    select p_workspace_id, p_customer, p_subscription, p_status, p_period_end, p_cancel, p_event_at
     where exists (select 1 from public.workspaces w where w.id = p_workspace_id) -- Si el taller ya se borró, no falla: no hace nada
    on conflict (workspace_id) do update set                                   -- Si ya había fila, la actualizo. excluded = lo que intentaba insertar
        provider_customer_id = excluded.provider_customer_id,
        provider_subscription_id = excluded.provider_subscription_id,
        status = excluded.status,
        current_period_end = excluded.current_period_end,
        cancel_at_period_end = excluded.cancel_at_period_end,
        event_at = excluded.event_at,
        updated_at = now()
    where excluded.event_at >= s.event_at                                      -- Un aviso viejo que llega tarde no pisa a uno nuevo
      and (s.provider_subscription_id is not distinct from excluded.provider_subscription_id -- Es la misma suscripción…
           or excluded.status in ('trialing', 'active'));                      -- …o una nueva que ya funciona. Así, cancelar la vieja no apaga la nueva
$$;

/* Permisos: el miembro lee el plan de su taller; nadie lo escribe desde la web. */
revoke all on public.subscriptions, public.trials from anon, authenticated;
grant select on public.subscriptions to authenticated;                         -- Solo lectura. trials no se lee: ya sale en workspace_status
alter table public.subscriptions enable row level security;
alter table public.trials enable row level security;                           -- Sin políticas a propósito: cerrada del todo
create policy subscriptions_select on public.subscriptions
    for select to authenticated
    using (public.has_role(workspace_id, array['owner', 'manager']));          -- Es dinero: el operario no

revoke execute on function public.start_trial() from public, anon, authenticated; -- Solo la usa el trigger
revoke execute on function public.has_plan(uuid) from public, anon;
grant execute on function public.has_plan(uuid) to authenticated;
revoke execute on function public.workspace_status(uuid) from public, anon;
grant execute on function public.workspace_status(uuid) to authenticated;
revoke execute on function public.apply_subscription(uuid, text, text, text, timestamptz, boolean, timestamptz) from public, anon, authenticated; -- Nadie desde la web…
grant execute on function public.apply_subscription(uuid, text, text, text, timestamptz, boolean, timestamptz) to service_role;                  -- …solo el servidor

/* Sin plan, el taller queda en SOLO LECTURA: se puede ver, exportar y borrar, no escribir.
   Las políticas normales se suman con OR (basta una). Una política RESTRICTIVE se suma con
   AND: hay que cumplirla además de las otras. Por eso puedo añadir el pago sin tocar las que
   ya estaban. */
create policy quotes_plan_insert on public.quotes as restrictive
    for insert to authenticated with check (public.has_plan(workspace_id));
create policy quotes_plan_update on public.quotes as restrictive
    for update to authenticated using (true) with check (public.has_plan(workspace_id)); -- using (true): no esconde filas, solo valida el resultado
create policy business_plan_insert on public.business as restrictive
    for insert to authenticated with check (public.has_plan(workspace_id));
create policy business_plan_update on public.business as restrictive
    for update to authenticated using (true) with check (public.has_plan(workspace_id));
