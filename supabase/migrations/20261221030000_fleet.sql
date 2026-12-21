/* LAS IMPRESORAS EN LA NUBE
   El agente (agent/) corre en el ordenador del taller, habla con las impresoras y sube su
   estado. Así se ven desde el móvil. Nunca sube IP, número de serie ni códigos.
   Vincularlo funciona como en la tele: el agente enseña un código corto y yo lo escribo en
   la web, donde ya he entrado. */

/* printer_limit: cuántas impresoras por taller. */
create function public.printer_limit() returns int
language sql immutable set search_path = '' as $$ select 50 $$;                -- En un solo sitio, como seat_limit

/* Tabla agents: cada ordenador vinculado. */
create table public.agents (
    id uuid primary key default gen_random_uuid(),
    workspace_id uuid not null references public.workspaces(id) on delete cascade, -- Es del taller, no de quien lo vinculó
    name text not null check (char_length(name) between 1 and 60),             -- El nombre del ordenador
    token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),     -- Huella del token. El token solo existe en ese ordenador
    created_at timestamptz not null default now(),
    last_seen_at timestamptz,                                                  -- Última vez que habló. Sirve para saber si está apagado
    revoked_at timestamptz                                                     -- Anulado: su token deja de valer
);
create index agents_workspace_idx on public.agents (workspace_id);

/* Tabla pairings: los códigos de vinculación. Duran 10 minutos. */
create table public.pairings (
    device_code_hash text primary key check (device_code_hash ~ '^[0-9a-f]{64}$'), -- Huella del código largo, el que solo sabe el agente
    user_code text not null unique,                                            -- El corto, el que escribo yo: K7QX-M2PD
    agent_name text not null check (char_length(agent_name) between 1 and 60),
    workspace_id uuid references public.workspaces(id) on delete cascade,      -- Nulo hasta que alguien lo confirma
    expires_at timestamptz not null default now() + interval '10 minutes'
);

/* Tabla printers: cada impresora que ha contado un agente. */
create table public.printers (
    id uuid primary key default gen_random_uuid(),
    workspace_id uuid not null references public.workspaces(id) on delete cascade,
    agent_id uuid not null references public.agents(id) on delete cascade,     -- Quién la ve
    local_id text not null check (local_id ~ '^[a-z0-9][a-z0-9-]{0,39}$'),     -- El id que le da el agente en su ordenador
    name text not null check (char_length(name) between 1 and 60),
    brand text not null check (char_length(brand) between 1 and 30),
    model text check (char_length(model) <= 30),
    unique (agent_id, local_id)                                                -- La misma impresora no se duplica al reenviar
);
create index printers_workspace_idx on public.printers (workspace_id);

/* Tabla printer_status: el ÚLTIMO estado de cada una. Se pisa; no guarda historial.
   Va aparte de printers porque cambia cada pocos segundos y el nombre casi nunca. */
create table public.printer_status (
    printer_id uuid primary key references public.printers(id) on delete cascade, -- Uno a uno
    workspace_id uuid not null references public.workspaces(id) on delete cascade,
    status jsonb not null check (octet_length(status::text) <= 8000),          -- El mismo JSON que da el agente en local
    updated_at timestamptz not null default now()
);

/* Tabla jobs: las impresiones terminadas y en curso. */
create table public.jobs (
    printer_id uuid not null references public.printers(id) on delete cascade,
    job_id text not null check (char_length(job_id) between 1 and 120),        -- El id del agente: reenviar un trabajo lo actualiza, no lo duplica
    workspace_id uuid not null references public.workspaces(id) on delete cascade,
    name text check (char_length(name) <= 200),
    started_at timestamptz not null,
    started_approx boolean not null default false,                             -- true = el agente llegó a mitad y calculó el inicio
    ended_at timestamptz,
    outcome text check (outcome in ('finished', 'failed', 'cancelled', 'unknown')),
    estimated_minutes numeric check (estimated_minutes >= 0),                  -- Lo que decía el laminador
    real_minutes numeric check (real_minutes >= 0),                            -- Lo que tardó
    primary key (printer_id, job_id),
    check ((ended_at is null) = (outcome is null))                             -- O está abierto (sin fin ni resultado) o cerrado (con los dos)
);
create index jobs_workspace_idx on public.jobs (workspace_id, started_at desc); -- Los últimos primero

/* agent_pair_start: el agente pide un código. Lo llama SIN sesión: aún no es de nadie. */
create function public.agent_pair_start(p_name text) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_device text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''); -- Código largo y secreto
    v_abc text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';                          -- 32 caracteres sin I, O, 0 ni 1, que se confunden al leerlos
    v_bytes bytea := sha256(gen_random_uuid()::text::bytea);                   -- Bytes al azar para el código corto
    v_code text := '';
begin
    delete from public.pairings where expires_at < now();                      -- Limpio los caducados
    if (select count(*) from public.pairings) >= 1000 then                     -- Tope global: al no pedir sesión, alguien podría llenar la tabla
        raise exception 'try again later' using errcode = '54000';
    end if;
    for i in 0..7 loop                                                         -- Ocho letras
        v_code := v_code || substr(v_abc, 1 + get_byte(v_bytes, i) % 32, 1);   -- % es el resto: un byte (0-255) pasa a 0-31. 256 es múltiplo de 32, así que todas salen igual de probables
        if i = 3 then v_code := v_code || '-'; end if;                         -- Guion en medio, para leerlo mejor
    end loop;
    insert into public.pairings (device_code_hash, user_code, agent_name)
    values (encode(sha256(v_device::bytea), 'hex'), v_code, coalesce(nullif(left(trim(p_name), 60), ''), 'Agent')); -- nullif: si queda vacío, nulo; coalesce: y entonces 'Agent'
    return jsonb_build_object('deviceCode', v_device, 'userCode', v_code, 'expiresIn', 600);
end;
$$;

/* agent_pair_confirm: escribo el código corto en la web, ya con mi sesión. */
create function public.agent_pair_confirm(p_workspace_id uuid, p_user_code text) returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_name text;
begin
    if not public.has_role(p_workspace_id, array['owner', 'manager']) then     -- Vincular impresoras: jefe o encargado
        raise exception 'not allowed' using errcode = '42501';
    end if;
    if not public.has_plan(p_workspace_id) then
        raise exception 'plan required' using errcode = '42501';
    end if;
    update public.pairings set workspace_id = p_workspace_id
     where user_code = upper(trim(p_user_code)) and workspace_id is null and expires_at > now() -- Sin confirmar y sin caducar
     returning agent_name into v_name;
    if v_name is null then
        raise exception 'code not valid' using errcode = '22023';
    end if;
    return v_name;                                                             -- Para poder decir "Vinculado: PC del taller"
end;
$$;

/* agent_pair_poll: el agente pregunta cada pocos segundos si ya lo han confirmado. */
create function public.agent_pair_poll(p_device_code text) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_pair public.pairings;
    v_token text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
    select * into v_pair from public.pairings
     where device_code_hash = encode(sha256(p_device_code::bytea), 'hex') and expires_at > now()
       for update;
    if not found then
        return jsonb_build_object('status', 'expired');
    end if;
    if v_pair.workspace_id is null then
        return jsonb_build_object('status', 'pending');                        -- Aún no
    end if;
    insert into public.agents (workspace_id, name, token_hash)
    values (v_pair.workspace_id, v_pair.agent_name, encode(sha256(v_token::bytea), 'hex'));
    delete from public.pairings where device_code_hash = v_pair.device_code_hash; -- Un solo uso
    return jsonb_build_object('status', 'linked', 'token', v_token);           -- El token sale una vez y no se vuelve a ver
end;
$$;

/* agent_push: el agente sube estados y trabajos. No tiene sesión: se identifica con su token.
   Con ese token solo se puede escribir impresoras de su taller. No se puede leer nada. */
create function public.agent_push(p_token text, p_printers jsonb, p_jobs jsonb) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_agent public.agents;
    v_item jsonb;                                                              -- Cada elemento de la lista, según la recorro
    v_printer uuid;
begin
    select * into v_agent from public.agents
     where token_hash = encode(sha256(p_token::bytea), 'hex') and revoked_at is null
       for update;                                                             -- Bloqueo: dos envíos del mismo agente van en orden
    if not found then
        return jsonb_build_object('status', 'revoked');                        -- El agente lo entiende y deja de enviar
    end if;
    if not public.has_plan(v_agent.workspace_id) then
        return jsonb_build_object('status', 'no-plan');
    end if;
    if v_agent.last_seen_at > clock_timestamp() - interval '2 seconds' then
        return jsonb_build_object('status', 'too-fast');                       -- Un agente estropeado no puede ahogar la base de datos
    end if;
    if jsonb_typeof(p_printers) <> 'array' or jsonb_typeof(p_jobs) <> 'array'
       or jsonb_array_length(p_printers) > public.printer_limit() or jsonb_array_length(p_jobs) > 200 then
        raise exception 'bad payload' using errcode = '22023';
    end if;
    update public.agents set last_seen_at = clock_timestamp() where id = v_agent.id;

    for v_item in select * from jsonb_array_elements(p_printers) loop          -- Impresora a impresora
        select id into v_printer from public.printers where agent_id = v_agent.id and local_id = v_item ->> 'id';
        if v_printer is null then                                              -- Es nueva
            perform 1 from public.workspaces where id = v_agent.workspace_id for update; -- Bloqueo el taller para contar bien
            if (select count(*) from public.printers where workspace_id = v_agent.workspace_id) >= public.printer_limit() then
                continue;                                                      -- Llena: me la salto y sigo con las demás
            end if;
            insert into public.printers (workspace_id, agent_id, local_id, name, brand, model)
            values (v_agent.workspace_id, v_agent.id, v_item ->> 'id', left(v_item ->> 'name', 60), left(v_item ->> 'brand', 30), left(v_item ->> 'model', 30))
            returning id into v_printer;
        else
            update public.printers set name = left(v_item ->> 'name', 60), model = left(v_item ->> 'model', 30)
             where id = v_printer and (name, coalesce(model, '')) is distinct from (left(v_item ->> 'name', 60), coalesce(left(v_item ->> 'model', 30), '')); -- Solo escribo si algo cambió
        end if;
        insert into public.printer_status (printer_id, workspace_id, status, updated_at)
        values (v_printer, v_agent.workspace_id,
                jsonb_build_object('connection', v_item -> 'connection', 'state', v_item -> 'state', 'job', v_item -> 'job',
                                   'temps', v_item -> 'temps', 'error', v_item -> 'error', 'printMessage', v_item -> 'printMessage'), -- Copio solo los campos que conozco: si el agente mandara una IP por error, no se guarda
                clock_timestamp())
        on conflict (printer_id) do update set status = excluded.status, updated_at = excluded.updated_at;
    end loop;

    insert into public.jobs (printer_id, job_id, workspace_id, name, started_at, started_approx, ended_at, outcome, estimated_minutes, real_minutes)
    select p.id, j ->> 'id', v_agent.workspace_id, left(j ->> 'name', 200), (j ->> 'startedAt')::timestamptz,
           coalesce((j ->> 'startedApprox')::boolean, false), (j ->> 'endedAt')::timestamptz, j ->> 'outcome',
           (j ->> 'estimatedMinutes')::numeric, (j ->> 'realMinutes')::numeric
      from jsonb_array_elements(p_jobs) as j
      join public.printers p on p.agent_id = v_agent.id and p.local_id = j ->> 'printerId' -- Solo trabajos de impresoras de ESTE agente
    on conflict (printer_id, job_id) do update set                             -- Ya estaba: seguramente acaba de terminar
        name = excluded.name, ended_at = excluded.ended_at, outcome = excluded.outcome,
        estimated_minutes = excluded.estimated_minutes, real_minutes = excluded.real_minutes;
    return jsonb_build_object('status', 'ok');
end;
$$;

/* revoke_agent: desvincular un ordenador. Se marca y no se borra: así no pierdo su historial. */
create function public.revoke_agent(p_id uuid) returns void
language sql
security definer
set search_path = ''
as $$
    update public.agents set revoked_at = now()
     where id = p_id and revoked_at is null
       and public.has_role(workspace_id, array['owner', 'manager']);
$$;

/* Permisos: la web solo lee. Todo se escribe por las funciones de arriba. */
revoke all on public.agents, public.pairings, public.printers, public.printer_status, public.jobs from anon, authenticated;
grant select (id, workspace_id, name, created_at, last_seen_at, revoked_at) on public.agents to authenticated; -- Todo menos token_hash
grant select on public.printers, public.printer_status, public.jobs to authenticated;
alter table public.agents enable row level security;
alter table public.pairings enable row level security;                         -- Sin políticas: nadie la lee
alter table public.printers enable row level security;
alter table public.printer_status enable row level security;
alter table public.jobs enable row level security;
create policy agents_read on public.agents for select to authenticated using (public.has_role(workspace_id, array['owner', 'manager']));
create policy printers_read on public.printers for select to authenticated using (public.is_member(workspace_id));             -- El operario sí ve las impresoras: es su trabajo
create policy printer_status_read on public.printer_status for select to authenticated using (public.is_member(workspace_id));
create policy jobs_read on public.jobs for select to authenticated using (public.is_member(workspace_id));

revoke execute on function public.agent_pair_start(text) from public;          -- Primero a cero…
revoke execute on function public.agent_pair_poll(text) from public;
revoke execute on function public.agent_push(text, jsonb, jsonb) from public;
revoke execute on function public.agent_pair_confirm(uuid, text) from public, anon;
revoke execute on function public.revoke_agent(uuid) from public, anon;
revoke execute on function public.printer_limit() from public, anon;
grant execute on function public.agent_pair_start(text) to anon;               -- …y las tres del agente, a anon: no tiene sesión, su llave es el token
grant execute on function public.agent_pair_poll(text) to anon;
grant execute on function public.agent_push(text, jsonb, jsonb) to anon;
grant execute on function public.agent_pair_confirm(uuid, text) to authenticated;
grant execute on function public.revoke_agent(uuid) to authenticated;
grant execute on function public.printer_limit() to authenticated;

/* Realtime: Supabase avisa a la web cuando cambia un estado, sin tener que preguntar.
   La publicación existe en Supabase y no en un Postgres normal, por eso el if. */
do $$
begin
    if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
        alter publication supabase_realtime add table public.printer_status;
    end if;
end;
$$;
