/* LAS PERSONAS DEL TALLER: invitar, aceptar, quitar, cambiar rol y borrar la cuenta
   memberships e invitations no se escriben desde la web, así que todo pasa por estas
   funciones. Son security definer: se saltan RLS y por eso cada una comprueba el permiso en
   su primera línea. */

/* seat_limit: cuántas personas caben en un taller, contando al jefe.
   En un solo sitio, para que cambiar el plan sea cambiar un número. */
create function public.seat_limit() returns int
language sql immutable set search_path = ''                                    -- immutable: siempre devuelve lo mismo
as $$ select 5 $$;

/* create_invitation: crea la invitación y devuelve el token.
   Es la única vez que el token existe en claro. La web lo mete en un enlace. */
create function public.create_invitation(p_workspace_id uuid, p_email text, p_role text) returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_token text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''); -- Dos uuid seguidos y sin guiones: 244 bits al azar, imposible de adivinar
    v_email text := lower(trim(p_email));                                      -- Sin espacios y en minúsculas
begin
    if not public.has_role(p_workspace_id, array['owner']) then                -- Solo el jefe invita
        raise exception 'only the owner can invite' using errcode = '42501';
    end if;
    if not public.has_plan(p_workspace_id) then
        raise exception 'plan required' using errcode = '42501';
    end if;
    if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then                            -- Algo@algo.algo. !~ es "no casa con esta expresión regular"
        raise exception 'invalid email' using errcode = '22023';
    end if;
    perform 1 from public.workspaces where id = p_workspace_id for update;     -- Bloqueo el taller: dos invitaciones a la vez no pueden pasarse del límite
    update public.invitations set revoked_at = now()                           -- Invitar otra vez al mismo correo anula la invitación anterior
     where workspace_id = p_workspace_id and lower(email) = v_email and accepted_at is null and revoked_at is null;
    if (select count(*) from public.memberships where workspace_id = p_workspace_id)
     + (select count(*) from public.invitations where workspace_id = p_workspace_id
          and accepted_at is null and revoked_at is null and expires_at > now())
       >= public.seat_limit() then                                             -- Cuentan los que están y los invitados pendientes
        raise exception 'no seats left' using errcode = '54000';
    end if;
    insert into public.invitations (workspace_id, email, role, token_hash, invited_by, expires_at)
    values (p_workspace_id, v_email, p_role,
            encode(sha256(v_token::bytea), 'hex'),                             -- Guardo la huella: sha256 da bytes y encode los pasa a hexadecimal
            (select auth.uid()), now() + interval '7 days');
    return v_token;
end;
$$;

/* accept_invitation: el invitado entra en el taller. */
create function public.accept_invitation(p_token text) returns uuid            -- Devuelve el taller, para abrirlo
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_inv public.invitations;
    v_ws uuid;
begin
    select workspace_id into v_ws from public.invitations                      -- Calculo la huella de lo que me traen y la busco
     where token_hash = encode(sha256(p_token::bytea), 'hex');
    perform 1 from public.workspaces where id = v_ws for update;               -- Mismo bloqueo y mismo orden que al invitar: así no hay interbloqueo
    select * into v_inv from public.invitations
     where token_hash = encode(sha256(p_token::bytea), 'hex')
       and accepted_at is null and revoked_at is null and expires_at > now()   -- Sin usar, sin anular y sin caducar
       for update;
    if not found then
        raise exception 'invitation not valid' using errcode = '42501';
    end if;
    if not exists (select 1 from auth.users u where u.id = (select auth.uid())
                    and lower(u.email) = lower(v_inv.email)                    -- El correo de mi cuenta es el invitado: reenviar el enlace a otro no sirve
                    and u.email_confirmed_at is not null) then                 -- Y está confirmado
        raise exception 'invitation is for another email' using errcode = '42501';
    end if;
    if not public.has_plan(v_ws) then
        raise exception 'plan required' using errcode = '42501';
    end if;
    if (select count(*) from public.memberships where workspace_id = v_ws) >= public.seat_limit() then
        raise exception 'no seats left' using errcode = '54000';
    end if;
    insert into public.memberships (workspace_id, user_id, role)
    values (v_ws, (select auth.uid()), v_inv.role)
    on conflict do nothing;                                                    -- Si ya era miembro, se queda con el rol que tenía
    update public.invitations set accepted_at = now() where id = v_inv.id;     -- Un solo uso
    return v_ws;
end;
$$;

/* revoke_invitation: anular una invitación pendiente. */
create function public.revoke_invitation(p_id uuid) returns void
language sql
security definer
set search_path = ''
as $$
    update public.invitations set revoked_at = now()
     where id = p_id and accepted_at is null and revoked_at is null
       and public.has_role(workspace_id, array['owner']);                      -- Si no soy el jefe, no toca ninguna fila
$$;

/* remove_member: el jefe quita a alguien, o alguien se va. */
create function public.remove_member(p_workspace_id uuid, p_user_id uuid) returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
    if not (public.has_role(p_workspace_id, array['owner'])                    -- El jefe…
            or (public.is_member(p_workspace_id) and p_user_id = (select auth.uid()))) then -- …o yo mismo
        raise exception 'not allowed' using errcode = '42501';
    end if;
    delete from public.memberships
     where workspace_id = p_workspace_id and user_id = p_user_id and role <> 'owner'; -- <> es "distinto de". Al jefe no se le puede quitar
end;
$$;

/* set_member_role: el jefe cambia a alguien entre encargado y operario. */
create function public.set_member_role(p_workspace_id uuid, p_user_id uuid, p_role text) returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
    if not public.has_role(p_workspace_id, array['owner']) then
        raise exception 'only the owner can change roles' using errcode = '42501';
    end if;
    if p_role is null or p_role not in ('manager', 'operator') then            -- Sin 'owner': el taller tiene un solo jefe
        raise exception 'unknown role' using errcode = '23514';
    end if;
    update public.memberships set role = p_role
     where workspace_id = p_workspace_id and user_id = p_user_id and role <> 'owner';
end;
$$;

/* list_members: los miembros con su correo.
   Los correos están en auth.users, que la web no puede leer. Esta función enseña solo los de
   mi taller. */
create function public.list_members(p_workspace_id uuid)
returns table (user_id uuid, email text, role text, since timestamptz)         -- Devuelve filas, como si fuera una tabla
language sql
stable
security definer
set search_path = ''
as $$
    select m.user_id, u.email::text, m.role, m.created_at
      from public.memberships m
      join auth.users u on u.id = m.user_id
     where m.workspace_id = p_workspace_id
       and public.is_member(p_workspace_id)                                    -- Si no soy miembro, cero filas
     order by m.created_at;
$$;

/* delete_my_workspaces: el primer paso de "borrar mi cuenta".
   Como owner_id es restrict, la cuenta no se puede borrar con talleres. Borro los que son solo
   míos, y me niego si en alguno hay más gente: se quedarían sin sus datos. */
create function public.delete_my_workspaces() returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_me uuid := (select auth.uid());
begin
    if v_me is null then
        raise exception 'no session' using errcode = '42501';
    end if;
    perform 1 from public.workspaces where owner_id = v_me for update;         -- Bloqueo: que nadie entre mientras lo compruebo
    if exists (select 1 from public.workspaces w join public.memberships m on m.workspace_id = w.id
                where w.owner_id = v_me and m.user_id <> v_me) then
        raise exception 'workspace has other members' using errcode = '55000'; -- 55000 = el objeto no está en el estado necesario
    end if;
    if exists (select 1 from public.workspaces w join public.subscriptions s on s.workspace_id = w.id
                where w.owner_id = v_me and s.status in ('trialing', 'active', 'past_due') and not s.cancel_at_period_end) then
        raise exception 'subscription still active' using errcode = '55000';   -- Primero cancelar el pago: si no, Polar seguiría cobrando a una cuenta que no existe
    end if;
    delete from public.workspaces where owner_id = v_me;                       -- cascade se lleva todo lo del taller
end;
$$;

/* Permisos: ninguna sin sesión. El bucle evita olvidar alguna. */
do $$
declare
    f text;
begin
    foreach f in array array['seat_limit()', 'create_invitation(uuid, text, text)', 'accept_invitation(text)', 'revoke_invitation(uuid)',
                             'remove_member(uuid, uuid)', 'set_member_role(uuid, uuid, text)', 'list_members(uuid)', 'delete_my_workspaces()'] loop
        execute 'revoke execute on function public.' || f || ' from public, anon';
        execute 'grant execute on function public.' || f || ' to authenticated';
    end loop;
end;
$$;
