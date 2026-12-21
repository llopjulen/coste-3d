/* PRESUPUESTOS Y DATOS DEL NEGOCIO
   Las dos tablas son de finanzas: llevan precios y costes, así que las ven el jefe y el
   encargado y no el operario. */

/* Tabla quotes: un presupuesto guardado. */
create table public.quotes (
    workspace_id uuid not null references public.workspaces(id) on delete cascade, -- De qué taller es. Se va con él
    id bigint not null,                                                  -- El id que ya usa la web (Date.now()). bigint porque son 13 cifras y un int llega a 2.147 millones
    created_by uuid references auth.users(id) on delete set null,        -- Quién lo creó. set null: si se va, el presupuesto sigue siendo del taller
    payload jsonb not null,                                              -- El presupuesto entero, tal como lo guarda la web. jsonb = JSON ya analizado, en binario
    schema_version int not null default 1,                               -- Versión del formato de payload, para poder convertir los antiguos
    deleted_at timestamptz,                                              -- Marca de borrado (tombstone). Nulo = vivo. Si borrara la fila, otro dispositivo creería que falta y la volvería a subir
    updated_at timestamptz not null default now(),                       -- Última edición. Decide qué versión gana al sincronizar
    primary key (workspace_id, id),                                      -- El id lo genera cada dispositivo: es único dentro del taller, no en el mundo
    constraint quotes_payload_size check (octet_length(payload::text) < 200000) -- Tope de 200 kB. octet_length cuenta bytes, no letras
);

/* set_updated_at: función de trigger que pone la hora del servidor.
   El cliente no decide este campo: su reloj puede ir mal o mentir. */
create function public.set_updated_at() returns trigger   -- returns trigger: tipo especial para las funciones que llama un trigger
language plpgsql                                          -- Lenguaje con begin/end, if y variables
set search_path = ''                                      -- La misma costumbre en todas las funciones
as $$
begin
    new.updated_at = now();                               -- new es la fila a punto de guardarse. Piso lo que mandara el cliente
    return new;                                           -- Lo que devuelve un trigger BEFORE es lo que se guarda. Devolver null cancelaría la escritura
end;
$$;

/* set_created_by: función de trigger que apunta quién creó la fila. */
create function public.set_created_by() returns trigger
language plpgsql
set search_path = ''
as $$
begin
    if tg_op = 'INSERT' then                              -- tg_op dice qué operación disparó el trigger
        new.created_by = (select auth.uid());             -- Al crear: quien hace la petición, diga lo que diga el cliente
    elsif current_user in ('authenticated', 'anon') then  -- Al editar DESDE LA WEB (esos son los roles de la web)
        new.created_by = old.created_by;                  -- old es la fila de antes: el autor no cambia
    end if;                                               -- Si edita la propia base de datos, no entro: el "on delete set null" es un update, y si lo deshiciera no se podría borrar una cuenta
    return new;
end;
$$;

create trigger quotes_set_updated_at                      -- El trigger une una tabla con su función
    before insert or update on public.quotes              -- before: antes de escribir, que es cuando aún puedo cambiar new
    for each row execute function public.set_updated_at(); -- Una vez por fila

create trigger quotes_set_created_by                      -- El segundo trigger de la tabla
    before insert or update on public.quotes
    for each row execute function public.set_created_by();

revoke all on public.quotes from anon, authenticated;                          -- Primer candado: a cero
grant select, insert, update, delete on public.quotes to authenticated;        -- Y devuelvo las cuatro operaciones a quien tiene sesión
alter table public.quotes enable row level security;                           -- Segundo candado

create policy quotes_finance on public.quotes                                  -- Una política para todo
    for all to authenticated                                                   -- all = select, insert, update y delete
    using      (public.has_role(workspace_id, array['owner', 'manager']))      -- Veo y toco los de mi taller, si soy jefe o encargado
    with check (public.has_role(workspace_id, array['owner', 'manager']));     -- Y no puedo mover uno a un taller ajeno cambiándole el workspace_id

/* Tabla business: los datos que salen en el presupuesto (nombre, logo, impuesto). */
create table public.business (
    workspace_id uuid primary key references public.workspaces(id) on delete cascade, -- El taller ES la clave primaria: así solo cabe una fila por taller
    payload jsonb not null,                                                    -- Los datos, tal como los guarda la web
    updated_at timestamptz not null default now(),                             -- Última edición
    constraint business_payload_size check (octet_length(payload::text) < 500000) -- 500 kB y no 200: aquí va el logo
);

create trigger business_set_updated_at                                         -- Reutilizo la función de quotes
    before insert or update on public.business
    for each row execute function public.set_updated_at();

revoke all on public.business from anon, authenticated;                        -- Mismo patrón que quotes
grant select, insert, update, delete on public.business to authenticated;
alter table public.business enable row level security;

create policy business_finance on public.business
    for all to authenticated
    using      (public.has_role(workspace_id, array['owner', 'manager']))      -- Jefe y encargado
    with check (public.has_role(workspace_id, array['owner', 'manager']));

/* create_workspace: crea el taller y me deja dentro como jefe.
   Una función es una sola transacción: o se crean las dos filas o ninguna. Con dos llamadas
   desde la web, un corte de red dejaría un taller sin jefe. */
create function public.create_workspace(p_name text) returns uuid              -- Devuelve el id del taller nuevo
language plpgsql                                                               -- Necesito una variable y dos sentencias
security invoker                                                               -- Con los permisos de quien llama: RLS se aplica dentro. Lo contrario que is_member
set search_path = ''
as $$
declare
    v_id uuid;                                                                 -- Variable para guardar el id del taller
begin
    insert into public.workspaces (name, owner_id)
    values (p_name, (select auth.uid()))                                       -- A mi nombre, que es lo que exige workspaces_insert
    returning id into v_id;                                                    -- returning devuelve la fila creada. Pasa por la política de lectura, por eso esa política incluye "o soy el dueño"

    insert into public.memberships (workspace_id, user_id, role)
    values (v_id, (select auth.uid()), 'owner');                               -- Mi fila de jefe, que cumple memberships_insert

    return v_id;
end;
$$;

/* Postgres deja ejecutar cualquier función nueva a todo el mundo (el rol especial public). */
revoke execute on function public.create_workspace(text) from public, anon;    -- Se lo quito a todos. Aquí public no es el esquema: significa "todos los roles"
grant execute on function public.create_workspace(text) to authenticated;      -- Y se lo devuelvo a quien tiene sesión
