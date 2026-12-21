/* PRESUPUESTOS ONLINE: el cliente lo abre en un enlace y lo acepta
   El taller manda un enlace en vez de un PDF. El cliente lo ve sin cuenta y pulsa aceptar o
   rechazar, y el taller ve la respuesta, y si lo ha abierto. */

/* Tabla quote_links: una copia del presupuesto tal como lo ve el cliente. */
create table public.quote_links (
    id uuid primary key default gen_random_uuid(),
    workspace_id uuid not null references public.workspaces(id) on delete cascade,
    token text not null unique default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), -- La parte secreta del enlace. Aquí SÍ en claro: el taller tiene que poder volver a copiarlo, y solo abre este presupuesto
    number text not null default '' check (char_length(number) <= 40),         -- Número visible del presupuesto
    customer_name text not null default '' check (char_length(customer_name) <= 80),
    payload jsonb not null check (octet_length(payload::text) < 600000),       -- Lo que ve el cliente: datos del taller, líneas y total. Nunca los costes
    quote_ids bigint[] not null default '{}' check (cardinality(quote_ids) <= 50), -- Los presupuestos de dentro. Es una lista de números; sirve para crear el pedido al aceptar
    status text not null default 'sent' check (status in ('sent', 'accepted', 'declined', 'cancelled')),
    answer_name text check (char_length(answer_name) <= 80),                   -- Quién ha respondido
    answer_note text check (char_length(answer_note) <= 500),                  -- Y qué ha dicho
    viewed_at timestamptz,                                                     -- Primera vez que se abrió
    answered_at timestamptz,
    expires_at timestamptz not null,                                           -- Hasta cuándo se puede aceptar
    created_by uuid references auth.users(id) on delete set null,
    created_at timestamptz not null default now(),
    constraint quote_links_no_costs check (not payload ?| array['cost', 'unitCost', 'margin', 'profit', 'inputs', 'breakdown']) -- ?| = ¿tiene alguna de estas claves? Última red, por si un fallo de la web metiera los costes
);
create index quote_links_workspace_idx on public.quote_links (workspace_id, created_at desc);
create trigger quote_links_set_created_by before insert or update on public.quote_links for each row execute function public.set_created_by();
create trigger quote_links_limit before insert on public.quote_links for each row execute function public.limit_rows('workspace_id', '5000');

revoke all on public.quote_links from anon, authenticated;                     -- anon no toca la tabla: solo entra por las funciones de abajo
grant select, delete on public.quote_links to authenticated;
grant insert (workspace_id, number, customer_name, payload, quote_ids, expires_at) on public.quote_links to authenticated; -- Al crear no se puede elegir el token ni nacer ya aceptado
alter table public.quote_links enable row level security;
create policy quote_links_finance on public.quote_links for all to authenticated
    using      (public.has_role(workspace_id, array['owner', 'manager']))
    with check (public.has_role(workspace_id, array['owner', 'manager']));
create policy quote_links_plan on public.quote_links as restrictive for insert to authenticated
    with check (public.has_plan(workspace_id));                                -- Crear enlaces es del plan. Los ya enviados siguen abriéndose

/* open_quote: lo que ve el cliente. Sin sesión: la llave es el token. */
create function public.open_quote(p_token text) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    v public.quote_links;
begin
    update public.quote_links set viewed_at = coalesce(viewed_at, now())       -- Apunto la primera visita
     where token = p_token and status <> 'cancelled'
     returning * into v;
    if not found then
        return null;                                                           -- No digo si no existe o si está anulado
    end if;
    return jsonb_build_object('payload', v.payload, 'status', v.status, 'expiresAt', v.expires_at,
                              'expired', v.expires_at < now(), 'answeredAt', v.answered_at); -- Ni el taller, ni los ids internos
end;
$$;

/* answer_quote: aceptar o rechazar. Se responde una vez. */
create function public.answer_quote(p_token text, p_accept boolean, p_name text, p_note text) returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_status text;
begin
    if p_accept is null or char_length(trim(coalesce(p_name, ''))) = 0 then
        raise exception 'name required' using errcode = '22023';
    end if;
    update public.quote_links
       set status = case when p_accept then 'accepted' else 'declined' end,    -- case: un if dentro de una expresión
           answer_name = left(trim(p_name), 80),
           answer_note = nullif(left(trim(coalesce(p_note, '')), 500), ''),
           answered_at = now()
     where token = p_token and status = 'sent' and expires_at > now()          -- Si ya respondió o caducó, no toca nada. En una sola sentencia: dos clics a la vez no cuentan doble
     returning status into v_status;
    if v_status is null then
        raise exception 'quote cannot be answered' using errcode = '55000';
    end if;
    return v_status;
end;
$$;

/* cancel_quote_link: el taller anula un enlace que aún no han respondido. */
create function public.cancel_quote_link(p_id uuid) returns void
language sql
security definer
set search_path = ''
as $$
    update public.quote_links set status = 'cancelled'
     where id = p_id and status = 'sent'
       and public.has_role(workspace_id, array['owner', 'manager']);
$$;

revoke execute on function public.open_quote(text) from public;
revoke execute on function public.answer_quote(text, boolean, text, text) from public;
revoke execute on function public.cancel_quote_link(uuid) from public, anon;
grant execute on function public.open_quote(text) to anon, authenticated;      -- El cliente no tiene cuenta; y si la tiene, también
grant execute on function public.answer_quote(text, boolean, text, text) to anon, authenticated;
grant execute on function public.cancel_quote_link(uuid) to authenticated;
