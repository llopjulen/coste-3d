/* EL TALLER: quién es quién
   Todo lo demás (presupuestos, pedidos, impresoras) cuelga de una fila de workspaces.
   Una cuenta suelta es un taller de una sola persona, así que no hay dos modelos.
   Diseño: docs/TALLER.md. Tests: supabase/tests/workspaces.test.sql. */

/* Tabla workspaces: el taller. */
create table public.workspaces (
    id uuid primary key default gen_random_uuid(),                          -- Identificador aleatorio de 128 bits. primary key = único + not null + índice. El default solo actúa si el insert no manda id
    name text not null check (char_length(name) between 1 and 80),          -- Nombre visible. El check rechaza un nombre vacío o de 10.000 letras
    owner_id uuid not null references auth.users(id) on delete restrict,    -- El jefe. Clave foránea: tiene que ser un usuario que exista. restrict: no se puede borrar esa cuenta mientras tenga el taller (error 23503)
    created_at timestamptz not null default now()                           -- Momento de creación, con zona horaria. Se escribe una vez, así que no necesita trigger
);

/* Tabla memberships: quién trabaja en qué taller y con qué rol.
   Una persona puede estar en varios talleres y un taller tiene varias personas:
   es una relación muchos a muchos, y esta es su tabla intermedia. */
create table public.memberships (
    workspace_id uuid not null references public.workspaces(id) on delete cascade, -- Si se borra el taller, sus membresías no tienen sentido: se van con él
    user_id uuid not null references auth.users(id) on delete cascade,             -- Si alguien borra su cuenta, se borra su membresía. Un empleado que se va no debe bloquear nada
    role text not null check (role in ('owner', 'manager', 'operator')),           -- Jefe, encargado u operario. text + check y no enum: añadir un rol es cambiar una línea
    created_at timestamptz not null default now(),                                 -- Desde cuándo
    primary key (workspace_id, user_id)                                            -- Clave compuesta: la misma persona no puede estar dos veces en el mismo taller
);

/* Un solo jefe por taller. Es un índice único PARCIAL: solo mete en el índice las filas que
   cumplen el where, y como es único no caben dos. Un check no sirve: mira una fila, y esta
   regla compara unas filas con otras. */
create unique index memberships_one_owner
    on public.memberships (workspace_id)     -- Lo que no se puede repetir es el taller…
    where role = 'owner';                    -- …pero solo entre las filas de jefe

/* Índice para "¿de qué talleres soy miembro?", la pregunta que más se hace.
   La clave primaria empieza por workspace_id, así que no sirve para buscar por persona
   (regla del prefijo izquierdo de un B-tree). */
create index memberships_user_idx on public.memberships (user_id, workspace_id);  -- Mismo par de columnas, en el orden contrario

/* is_member: "¿soy miembro de este taller?" (sí o no)
   La usan casi todas las políticas. Va en una función por dos motivos: se escribe una vez, y
   evita la recursión infinita (una política de memberships que consulta memberships se
   llamaría a sí misma sin fin). */
create function public.is_member(p_workspace_id uuid) returns boolean   -- Recibe el taller. NO recibe la persona: si lo hiciera, cualquiera podría preguntar por otro
language sql                                                            -- El cuerpo es una sola consulta, no hace falta plpgsql
stable                                                                  -- Prometo que solo lee; Postgres puede reutilizar el resultado dentro de una consulta
security definer                                                        -- Corre con los permisos de su dueño, que se salta RLS. Es lo que rompe la recursión
set search_path = ''                                                    -- Sin lista de esquemas: obliga a escribir public.x y nadie puede colar una tabla falsa con el mismo nombre
as $$
    select exists (                                      -- true si la consulta de dentro devuelve alguna fila
        select 1                                         -- Da igual qué columna: solo importa si hay fila
        from public.memberships                          -- Nombre completo, por el search_path vacío
        where workspace_id = p_workspace_id              -- El taller por el que pregunto
          and user_id = (select auth.uid())              -- Y yo. auth.uid() sale del token de la sesión, no se puede falsear
    );
$$;

/* has_role: "¿soy miembro Y con alguno de estos roles?"
   Igual que is_member más una línea. Recibe una lista para servir en los dos casos:
   array['owner'] (solo jefe) y array['owner','manager'] (finanzas). */
create function public.has_role(p_workspace_id uuid, p_roles text[]) returns boolean  -- text[] es una lista de textos
language sql                                             -- Una sola consulta
stable                                                   -- Solo lee
security definer                                         -- Se salta RLS, igual que is_member
set search_path = ''                                     -- Y con la misma protección
as $$
    select exists (                                      -- ¿Hay alguna fila que cumpla todo esto?
        select 1
        from public.memberships
        where workspace_id = p_workspace_id              -- Este taller
          and user_id = (select auth.uid())              -- Yo
          and role = any(p_roles)                        -- Mi rol coincide con alguno de la lista
    );
$$;

/* Tabla invitations: invitaciones por correo.
   Guarda la HUELLA del token y no el token: si alguien robara la tabla, no podría aceptar
   invitaciones ajenas, porque un hash no se puede invertir. */
create table public.invitations (
    id uuid primary key default gen_random_uuid(),                                 -- Identidad propia
    workspace_id uuid not null references public.workspaces(id) on delete cascade, -- A qué taller invita. Se va con él
    email text not null check (char_length(email) between 3 and 254),              -- A quién. Es un correo y no un user_id porque quizá aún no tiene cuenta
    role text not null check (role in ('manager', 'operator')),                    -- Sin 'owner': nadie se invita como jefe
    token_hash text not null unique,                                               -- Huella SHA-256 del token secreto del enlace
    invited_by uuid references auth.users(id) on delete set null,                  -- Quién invitó. set null: si se va, la invitación sigue y solo pierde el autor
    created_at timestamptz not null default now(),                                 -- Cuándo se creó
    expires_at timestamptz not null,                                               -- Cuándo caduca. Sin default: lo decide quien la crea
    accepted_at timestamptz,                                                       -- Sin not null a propósito: nulo significa "aún no aceptada"
    revoked_at timestamptz,                                                        -- Nulo significa "no anulada". Se marca en vez de borrar, para tener historial
    constraint invitations_token_hash_format check (token_hash ~ '^[0-9a-f]{64}$') -- Un SHA-256 son 64 cifras hexadecimales. Así no se guarda un token en claro por error
);

/* Una sola invitación ABIERTA por correo y taller. Otro índice único parcial. */
create unique index invitations_one_open
    on public.invitations (workspace_id, lower(email))   -- lower: Ana@x.com y ana@x.com cuentan como el mismo correo
    where accepted_at is null and revoked_at is null;    -- Las aceptadas o anuladas no cuentan: se puede volver a invitar

/* PERMISOS Y POLÍTICAS DE workspaces
   Hay dos candados distintos y hacen falta los dos:
   - grant/revoke decide qué OPERACIONES y COLUMNAS puede usar un rol de Postgres.
   - Las políticas RLS deciden qué FILAS.
   Supabase da todos los permisos por defecto, así que empiezo quitándolos. */
revoke all on public.workspaces from anon, authenticated;                -- anon = sin sesión; authenticated = con sesión. A cero los dos
grant select, insert, delete on public.workspaces to authenticated;      -- Con sesión: leer, crear y borrar (las políticas dirán qué filas)
grant update (name) on public.workspaces to authenticated;               -- Modificar, SOLO la columna name. owner_id no se toca nunca desde la web
alter table public.workspaces enable row level security;                 -- Enciende RLS. Encendido y sin políticas = nadie ve nada

create policy workspaces_select on public.workspaces                     -- Política de lectura
    for select to authenticated                                          -- Solo para quien tiene sesión
    using (public.is_member(id) or owner_id = (select auth.uid()));      -- Veo los talleres donde estoy, o los míos. Lo segundo hace falta al crear: en ese instante aún no soy miembro

create policy workspaces_insert on public.workspaces                     -- Política de creación
    for insert to authenticated
    with check (owner_id = (select auth.uid()));                         -- Solo creo talleres a mi nombre

create policy workspaces_update on public.workspaces                     -- Política de modificación
    for update to authenticated
    using      (public.has_role(id, array['owner']))                     -- using mira la fila ANTES: ¿puedo tocarla? Solo si soy el jefe
    with check (public.has_role(id, array['owner']));                    -- with check la mira DESPUÉS: ¿es válido lo que dejo?

create policy workspaces_delete on public.workspaces                     -- Política de borrado
    for delete to authenticated
    using (public.has_role(id, array['owner']));                         -- Solo el jefe. No hay with check porque no queda fila

/* PERMISOS Y POLÍTICAS DE memberships
   La web solo lee. Altas, bajas y cambios de rol van por funciones. La única excepción es
   apuntarme como jefe en un taller que acabo de crear. */
revoke all on public.memberships from anon, authenticated;               -- A cero
grant select, insert on public.memberships to authenticated;             -- Sin update ni delete: un operario no puede ascenderse a sí mismo
alter table public.memberships enable row level security;                -- Enciende RLS

create policy memberships_select on public.memberships                   -- Lectura
    for select to authenticated
    using (public.is_member(workspace_id));                              -- Veo a mis compañeros de taller. Uso la función para no caer en la recursión

create policy memberships_insert on public.memberships                   -- Alta
    for insert to authenticated
    with check (
        user_id = (select auth.uid())                                    -- Solo a mí mismo
        and role = 'owner'                                               -- Solo como jefe
        and exists (                                                     -- Y solo si el taller es mío
            select 1 from public.workspaces w                            -- w es un alias, para distinguir columnas con el mismo nombre
            where w.id = workspace_id and w.owner_id = (select auth.uid())
        )
    );

/* PERMISOS Y POLÍTICAS DE invitations
   Aquí se ven los dos candados juntos: la política elige filas (las de mi taller, si soy el
   jefe) y el permiso por columna esconde token_hash. */
revoke all on public.invitations from anon, authenticated;               -- A cero
grant select (id, workspace_id, email, role, invited_by, created_at, expires_at, accepted_at, revoked_at)
    on public.invitations to authenticated;                              -- Todas las columnas menos token_hash. Por eso un select * falla: hay que pedirlas por nombre
alter table public.invitations enable row level security;                -- Enciende RLS

create policy invitations_select on public.invitations                   -- Lectura, y no hay más políticas: escribir es cosa de funciones
    for select to authenticated
    using (public.has_role(workspace_id, array['owner']));               -- Solo el jefe
