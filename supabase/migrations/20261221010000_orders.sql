/* PEDIDOS Y CLIENTES
   Diseño: docs/PEDIDOS.md. Tests: supabase/tests/orders.test.sql.
   RLS filtra filas y no columnas. Como el operario ve los pedidos pero no el dinero, el
   dinero va en tablas aparte:
   - Producción (los tres roles): orders, order_lines, order_events.
   - Finanzas (jefe y encargado): customers, order_finance, order_line_prices, order_payments, order_counters. */

/* Tabla customers: la ficha de cada cliente. */
create table public.customers (
    id uuid primary key,                                                       -- Sin default: el id lo pone la web, que lo crea antes de guardar
    workspace_id uuid not null references public.workspaces(id) on delete cascade,
    name text not null check (char_length(name) between 1 and 80),             -- Los mismos límites que src/customers.js
    email text not null default '' check (char_length(email) <= 120),          -- Vacío y no nulo: así hay una sola forma de "no hay"
    phone text not null default '' check (char_length(phone) <= 40),
    notes text not null default '' check (char_length(notes) <= 1000),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    unique (workspace_id, id)                                                  -- El id ya es único. Esto existe para que orders pueda apuntar al PAR (taller, cliente)
);

/* Tabla orders: el pedido, sin dinero. */
create table public.orders (
    id uuid primary key,                                                       -- Lo pone la web
    workspace_id uuid not null references public.workspaces(id) on delete cascade,
    number int not null check (number > 0),                                    -- El número visible: #0012
    customer_id uuid,                                                          -- Enlace a la ficha. Puede ser nulo
    customer_name text not null default '' check (char_length(customer_name) <= 80), -- Copia del nombre de ese día, como en una factura. La ve el operario
    status text not null default 'pending' check (status in ('pending', 'printing', 'ready', 'delivered', 'cancelled')), -- Estado de fabricación. El pago va aparte
    due_at date,                                                               -- Fecha de entrega. date y no timestamptz: es un día, no un instante
    delivered_at date,                                                         -- El día que se entregó
    notes text not null default '' check (char_length(notes) <= 2000),
    created_by uuid references auth.users(id) on delete set null,              -- Quién lo creó
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    unique (workspace_id, number),                                             -- Dos pedidos del mismo taller no comparten número
    unique (workspace_id, id),                                                 -- Para las claves compuestas de las tablas hijas
    foreign key (workspace_id, customer_id)                                    -- Clave foránea compuesta: el cliente tiene que ser DEL MISMO taller
        references public.customers (workspace_id, id)
        on delete set null (customer_id)                                       -- Al borrar la ficha, solo customer_id queda nulo. El pedido y el nombre se quedan
);
create index orders_status_idx on public.orders (workspace_id, status);        -- Para la cola: los pedidos abiertos de mi taller
create index orders_due_idx on public.orders (workspace_id, due_at);           -- Para el calendario
create index orders_customer_idx on public.orders (workspace_id, customer_id); -- Para buscar los pedidos de un cliente y para el set null

/* Tabla order_lines: qué hay que imprimir, sin precios. */
create table public.order_lines (
    id uuid primary key,
    order_id uuid not null,                                                    -- A qué pedido pertenece
    workspace_id uuid not null,                                                -- Copiado del pedido, para que la política no tenga que buscarlo
    position int not null check (position >= 0),                               -- El orden. Una tabla no tiene orden propio; en el JSON era la posición de la lista
    quote_id bigint,                                                           -- El presupuesto de origen. Sin clave foránea: si se borra, el pedido no cambia
    name text not null check (char_length(name) between 1 and 80),
    qty int not null check (qty between 1 and 100000),                         -- Cantidad
    hours numeric check (hours is null or hours > 0),                          -- Horas de impresora por pieza buena
    unique (workspace_id, id),
    foreign key (workspace_id, order_id) references public.orders (workspace_id, id) on delete cascade -- El pedido tiene que ser del mismo taller. Se va con él
);
create index order_lines_order_idx on public.order_lines (order_id, position); -- Leer las líneas de un pedido ya ordenadas

/* Tabla order_events: el historial. Solo crece: nadie tiene permiso para cambiarlo ni borrarlo. */
create table public.order_events (
    id bigint generated always as identity primary key,                        -- Contador automático: aquí sí conviene, porque marca el orden de llegada
    order_id uuid not null,
    workspace_id uuid not null,
    at timestamptz not null,                                                   -- Cuándo pasó
    type text not null check (type in ('created', 'status', 'payment', 'paymentRemoved', 'edited')), -- Qué pasó
    from_status text,                                                          -- Estado anterior, si es un cambio de estado
    to_status text,                                                            -- Estado nuevo
    amount numeric(12,2),                                                      -- Importe, si es un pago
    actor_id uuid references auth.users(id) on delete set null,                -- Quién lo hizo
    foreign key (workspace_id, order_id) references public.orders (workspace_id, id) on delete cascade
);
/* El mismo evento no se guarda dos veces. nulls not distinct: dos nulos cuentan como iguales
   (lo normal en SQL es que un nulo no sea igual a nada, y entonces los repetidos se colarían). */
create unique index order_events_once on public.order_events
    (order_id, at, type, from_status, to_status, amount) nulls not distinct;

/* Tabla order_finance: el dinero del pedido. Una fila por pedido. */
create table public.order_finance (
    order_id uuid primary key,                                                 -- La clave es el pedido: relación uno a uno
    workspace_id uuid not null,
    shipping numeric(12,4) not null default 0 check (shipping >= 0),           -- numeric y no float: en binario 0,1 no existe exacto, y con dinero eso se nota
    discount numeric(12,4) not null default 0 check (discount >= 0),
    fees numeric(12,4) not null default 0 check (fees >= 0),                   -- Comisiones de la plataforma
    channel text not null default '' check (char_length(channel) <= 40),       -- Etsy, Wallapop, directo…
    foreign key (workspace_id, order_id) references public.orders (workspace_id, id) on delete cascade
);

/* Tabla order_line_prices: el precio y el coste de cada línea. Una fila por línea. */
create table public.order_line_prices (
    line_id uuid primary key,                                                  -- Uno a uno con order_lines
    workspace_id uuid not null,
    unit_price numeric(12,4) not null check (unit_price >= 0),                 -- 4 decimales: una pieza de 0,055 € existe
    unit_cost numeric(12,4) not null check (unit_cost >= 0),
    foreign key (workspace_id, line_id) references public.order_lines (workspace_id, id) on delete cascade
);

/* Tabla order_payments: cada cobro. Si está pagado o no, no se guarda: se calcula sumando. */
create table public.order_payments (
    id uuid primary key,
    order_id uuid not null,
    workspace_id uuid not null,
    amount numeric(12,2) not null check (amount > 0),                          -- 2 decimales: es dinero que se ha movido
    method text not null check (method in ('cash', 'card', 'transfer', 'bizum', 'platform', 'other')),
    paid_on date not null,                                                     -- El día del cobro
    note text not null default '' check (char_length(note) <= 120),
    foreign key (workspace_id, order_id) references public.orders (workspace_id, id) on delete cascade
);
create index order_payments_order_idx on public.order_payments (order_id);

/* Tabla order_counters: el último número usado en cada taller. */
create table public.order_counters (
    workspace_id uuid primary key references public.workspaces(id) on delete cascade,
    last_number int not null check (last_number > 0)
);

/* Triggers, reutilizando las funciones de quotes. */
create trigger customers_set_updated_at before insert or update on public.customers for each row execute function public.set_updated_at();
create trigger orders_set_updated_at before insert or update on public.orders for each row execute function public.set_updated_at();
create trigger orders_set_created_by before insert or update on public.orders for each row execute function public.set_created_by();

/* limit_rows: tope de filas. Sin él, una cuenta podría llenar la base de datos.
   Es una función para varias tablas: el trigger le pasa la columna y el máximo. */
create function public.limit_rows() returns trigger
language plpgsql
security definer                                                               -- Cuenta todas las filas, no solo las que ve quien llama
set search_path = ''
as $$
declare
    v_col text := tg_argv[0];                                                  -- tg_argv: los argumentos que escribí en el create trigger
    v_max int := tg_argv[1]::int;                                              -- ::int convierte de texto a número
    v_count int;
begin
    execute format('select count(*) from public.%I where %I = $1', tg_table_name, v_col) -- SQL montado al vuelo. %I pone el nombre entre comillas de forma segura
        into v_count using (to_jsonb(new) ->> v_col)::uuid;                    -- using rellena el $1. El valor nunca se pega en el texto: así no hay inyección SQL
    if v_count >= v_max then
        raise exception 'limit reached: % rows in %', v_max, tg_table_name using errcode = '54000'; -- 54000 = límite del programa superado
    end if;
    return new;
end;
$$;
revoke execute on function public.limit_rows() from public, anon, authenticated;
create trigger order_lines_limit before insert on public.order_lines for each row execute function public.limit_rows('order_id', '50');       -- 50 líneas por pedido
create trigger order_payments_limit before insert on public.order_payments for each row execute function public.limit_rows('order_id', '50'); -- 50 pagos por pedido
create trigger orders_limit before insert on public.orders for each row execute function public.limit_rows('workspace_id', '5000');           -- 5000 pedidos por taller
create trigger customers_limit before insert on public.customers for each row execute function public.limit_rows('workspace_id', '5000');     -- 5000 clientes por taller

/* Permisos: primero, todo cerrado. */
revoke all on public.customers, public.orders, public.order_lines, public.order_events,
              public.order_finance, public.order_line_prices, public.order_payments, public.order_counters
    from anon, authenticated;
grant select, insert, update, delete on public.customers, public.orders, public.order_lines,
              public.order_finance, public.order_line_prices, public.order_payments
    to authenticated;                                                          -- Las cuatro operaciones; las políticas dirán a quién
grant select, insert on public.order_events to authenticated;                  -- Historial: leer y añadir. Sin update ni delete, no se puede reescribir
grant select, insert, update on public.order_counters to authenticated;        -- Contador: sin delete

alter table public.customers enable row level security;                        -- RLS en las ocho
alter table public.orders enable row level security;
alter table public.order_lines enable row level security;
alter table public.order_events enable row level security;
alter table public.order_finance enable row level security;
alter table public.order_line_prices enable row level security;
alter table public.order_payments enable row level security;
alter table public.order_counters enable row level security;

/* Políticas de producción: leen los tres roles, escriben jefe y encargado. */
create policy orders_read on public.orders for select to authenticated
    using (public.is_member(workspace_id));                                    -- Cualquier miembro ve los pedidos
create policy orders_write on public.orders for all to authenticated
    using      (public.has_role(workspace_id, array['owner', 'manager']))      -- Escribir, solo finanzas. Las políticas se suman: leer sigue abierto a todos
    with check (public.has_role(workspace_id, array['owner', 'manager']));

create policy order_lines_read on public.order_lines for select to authenticated
    using (public.is_member(workspace_id));
create policy order_lines_write on public.order_lines for all to authenticated
    using (public.has_role(workspace_id, array['owner', 'manager']))
    with check (
        public.has_role(workspace_id, array['owner', 'manager'])
        and exists (select 1 from public.orders o                              -- Y el pedido padre es del mismo taller:
                    where o.id = order_id and o.workspace_id = order_lines.workspace_id) -- así nadie cuelga una línea de un pedido ajeno sabiendo su id
    );

create policy order_events_read on public.order_events for select to authenticated
    using (
        public.is_member(workspace_id)
        and (type in ('created', 'status', 'edited')                           -- Los eventos de producción, para todos
             or public.has_role(workspace_id, array['owner', 'manager']))      -- Los de pago llevan importe: solo finanzas
    );
create policy order_events_add on public.order_events for insert to authenticated
    with check (
        public.has_role(workspace_id, array['owner', 'manager'])
        and actor_id = (select auth.uid())                                     -- Solo puedo firmar con mi nombre
        and exists (select 1 from public.orders o
                    where o.id = order_id and o.workspace_id = order_events.workspace_id)
    );

/* Políticas de finanzas: jefe y encargado, para todo. */
create policy customers_finance on public.customers for all to authenticated
    using      (public.has_role(workspace_id, array['owner', 'manager']))
    with check (public.has_role(workspace_id, array['owner', 'manager']));
create policy order_finance_all on public.order_finance for all to authenticated
    using      (public.has_role(workspace_id, array['owner', 'manager']))
    with check (public.has_role(workspace_id, array['owner', 'manager']));     -- Que el pedido sea del mismo taller lo garantiza la clave foránea compuesta
create policy order_line_prices_all on public.order_line_prices for all to authenticated
    using      (public.has_role(workspace_id, array['owner', 'manager']))
    with check (public.has_role(workspace_id, array['owner', 'manager']));
create policy order_payments_all on public.order_payments for all to authenticated
    using      (public.has_role(workspace_id, array['owner', 'manager']))
    with check (public.has_role(workspace_id, array['owner', 'manager']));
create policy order_counters_all on public.order_counters for all to authenticated
    using      (public.has_role(workspace_id, array['owner', 'manager']))
    with check (public.has_role(workspace_id, array['owner', 'manager']));

/* Sin plan, solo lectura: las mismas políticas restrictivas que en quotes, en bucle. */
do $$                                                                          -- do ejecuta un bloque de plpgsql una vez, sin crear función
declare
    t text;
begin
    foreach t in array array['customers', 'orders', 'order_lines', 'order_events', 'order_finance', 'order_line_prices', 'order_payments', 'order_counters'] loop
        execute format('create policy %I on public.%I as restrictive for insert to authenticated with check (public.has_plan(workspace_id))', t || '_plan_insert', t); -- || une textos
        execute format('create policy %I on public.%I as restrictive for update to authenticated using (true) with check (public.has_plan(workspace_id))', t || '_plan_update', t);
    end loop;
end;
$$;

/* next_order_number: el siguiente número de pedido del taller.
   Todo en UNA sentencia. Leer el último y luego escribir el siguiente, en dos pasos, es una
   condición de carrera: dos personas a la vez leerían el mismo. Aquí Postgres bloquea la fila
   del contador y las pone en fila. Lo prueba scripts/db/order-numbers-race.sh. */
create function public.next_order_number(p_workspace_id uuid) returns int
language sql
security invoker                                                               -- RLS dentro: el operario y los de otro taller reciben un error
set search_path = ''
as $$
    insert into public.order_counters as c (workspace_id, last_number)
    values (p_workspace_id,
            1 + coalesce((select max(o.number) from public.orders o where o.workspace_id = p_workspace_id), 0)) -- Primera vez: uno más que el mayor pedido (los que vienen de localStorage ya traen número)
    on conflict (workspace_id) do update                                       -- Si el contador ya existe, sumo uno
        set last_number = 1 + greatest(c.last_number,                          -- greatest: el mayor de los dos. Nunca baja, aunque se borren pedidos
            coalesce((select max(o.number) from public.orders o where o.workspace_id = p_workspace_id), 0))
    returning last_number;                                                     -- Y devuelvo el que ha quedado
$$;

/* save_order: guarda un pedido entero, o nada.
   Recibe el JSON tal como lo tiene la web y lo reparte en seis tablas. Si algo falla a mitad,
   Postgres deshace todo: una función es una transacción (atomicidad). */
create function public.save_order(p_workspace_id uuid, p_order jsonb) returns uuid
language plpgsql
security invoker                                                               -- Con definer, RLS no se aplicaría y un taller podría pisar pedidos de otro
set search_path = ''
as $$
declare
    v_id uuid := (p_order ->> 'id')::uuid;                                     -- ->> saca un campo del JSON como texto
    v_me uuid := (select auth.uid());                                          -- Quién soy, según el token
begin
    if jsonb_array_length(coalesce(p_order -> 'history', '[]')) > 200 then     -- -> saca un campo como JSON
        raise exception 'too many events' using errcode = '54000';
    end if;

    /* 1. El pedido. on conflict: si el id ya existe, actualiza en vez de fallar (upsert). */
    insert into public.orders as o (id, workspace_id, number, customer_id, customer_name, status, due_at, delivered_at, notes, created_at)
    values (
        v_id,
        p_workspace_id,                                                        -- Del parámetro. Si el JSON trae otro taller, se ignora
        (p_order ->> 'number')::int,
        (p_order ->> 'customerId')::uuid,
        coalesce(p_order ->> 'customerName', ''),
        p_order ->> 'status',
        (p_order ->> 'dueAt')::date,
        (p_order ->> 'deliveredAt')::date,
        coalesce(p_order ->> 'notes', ''),
        coalesce((p_order ->> 'createdAt')::timestamptz, now())
    )
    on conflict (id) do update set
        number = excluded.number,
        customer_id = excluded.customer_id,
        customer_name = excluded.customer_name,
        status = excluded.status,
        due_at = excluded.due_at,
        delivered_at = excluded.delivered_at,
        notes = excluded.notes
    where o.workspace_id = p_workspace_id;                                     -- Si soy de dos talleres, no puedo mover un pedido de uno a otro
    if not found then                                                          -- found: ¿la última sentencia tocó alguna fila?
        raise exception 'order belongs to another workspace' using errcode = '42501';
    end if;

    /* 2. El dinero del pedido. */
    insert into public.order_finance (order_id, workspace_id, shipping, discount, fees, channel)
    values (v_id, p_workspace_id,
            coalesce((p_order ->> 'shipping')::numeric, 0),
            coalesce((p_order ->> 'discount')::numeric, 0),
            coalesce((p_order ->> 'fees')::numeric, 0),
            coalesce(p_order ->> 'channel', ''))
    on conflict (order_id) do update set
        shipping = excluded.shipping, discount = excluded.discount,
        fees = excluded.fees, channel = excluded.channel;

    /* 3. Las líneas. La web manda siempre la lista entera, así que borro y vuelvo a poner. */
    delete from public.order_lines where order_id = v_id;                      -- Se lleva sus precios por el cascade
    insert into public.order_lines (id, order_id, workspace_id, position, quote_id, name, qty, hours)
    select (l ->> 'id')::uuid, v_id, p_workspace_id, n - 1,                    -- n empieza en 1; position, en 0
           (l ->> 'quoteId')::bigint, l ->> 'name', (l ->> 'qty')::int, (l ->> 'hours')::numeric
      from jsonb_array_elements(coalesce(p_order -> 'lines', '[]')) with ordinality as t(l, n); -- Convierte la lista JSON en filas. with ordinality las numera
    insert into public.order_line_prices (line_id, workspace_id, unit_price, unit_cost)
    select (l ->> 'id')::uuid, p_workspace_id,
           coalesce((l ->> 'unitPrice')::numeric, 0), coalesce((l ->> 'unitCost')::numeric, 0)
      from jsonb_array_elements(coalesce(p_order -> 'lines', '[]')) as l;

    /* 4. Los pagos, igual. */
    delete from public.order_payments where order_id = v_id;
    insert into public.order_payments (id, order_id, workspace_id, amount, method, paid_on, note)
    select (p ->> 'id')::uuid, v_id, p_workspace_id,
           (p ->> 'amount')::numeric, p ->> 'method', (p ->> 'at')::date, coalesce(p ->> 'note', '')
      from jsonb_array_elements(coalesce(p_order -> 'payments', '[]')) as p;

    /* 5. El historial solo crece: añado los eventos que faltan y no borro ninguno. */
    insert into public.order_events (order_id, workspace_id, at, type, from_status, to_status, amount, actor_id)
    select v_id, p_workspace_id, (e ->> 'at')::timestamptz, e ->> 'type',
           e ->> 'from', e ->> 'to', (e ->> 'amount')::numeric, v_me
      from jsonb_array_elements(coalesce(p_order -> 'history', '[]')) with ordinality as t(e, n)
     where not exists (                                                        -- Solo los que no están ya
        select 1 from public.order_events x
         where x.order_id = v_id and x.at = (e ->> 'at')::timestamptz and x.type = e ->> 'type'
           and x.from_status is not distinct from e ->> 'from'                 -- is not distinct from: un "igual" que también vale con nulos
           and x.to_status is not distinct from e ->> 'to'
           and x.amount is not distinct from (e ->> 'amount')::numeric(12,2))
     order by n                                                                -- En el orden del JSON: dos eventos del mismo milisegundo se distinguen por su id, que se da al insertar
    on conflict do nothing;                                                    -- Y si otra pestaña lo acaba de meter, el índice único lo para

    return v_id;
end;
$$;

/* set_order_status: cambiar el estado, y nada más.
   Es lo único que puede hacer un operario. No tiene permiso de update sobre orders, porque una
   política no distingue columnas y podría cambiar también la fecha o las notas. */
create function public.set_order_status(p_order_id uuid, p_to text) returns void
language plpgsql
security definer                                                               -- Con los permisos del dueño, porque el operario no los tiene. Por eso compruebo todo a mano
set search_path = ''
as $$
declare
    v_order public.orders;
begin
    select * into v_order from public.orders where id = p_order_id for update; -- for update bloquea la fila: si dos la cambian a la vez, van en orden
    if not found or not public.is_member(v_order.workspace_id) then            -- El taller lo saco DEL PEDIDO, no de quien llama
        raise exception 'order not found' using errcode = '42501';             -- El mismo mensaje en los dos casos: no revelo si el pedido existe
    end if;
    if not public.has_plan(v_order.workspace_id) then
        raise exception 'plan required' using errcode = '42501';
    end if;
    if p_to is null or p_to not in ('pending', 'printing', 'ready', 'delivered', 'cancelled') then
        raise exception 'unknown status' using errcode = '23514';
    end if;
    if p_to = v_order.status then
        return;                                                                -- Ya estaba así: no ensucio el historial
    end if;
    update public.orders
       set status = p_to,
           delivered_at = case when p_to = 'delivered' then coalesce(delivered_at, current_date) end -- Entregado: pongo el día. Cualquier otro: case sin else da nulo
     where id = p_order_id;
    insert into public.order_events (order_id, workspace_id, at, type, from_status, to_status, actor_id)
    values (p_order_id, v_order.workspace_id,
            date_trunc('milliseconds', clock_timestamp()),                     -- Redondeo a milisegundos: JavaScript no guarda más, y así el evento se reconoce al volver
            'status', v_order.status, p_to, (select auth.uid()));
end;
$$;

revoke execute on function public.next_order_number(uuid) from public, anon;   -- Las tres funciones, solo con sesión
revoke execute on function public.save_order(uuid, jsonb) from public, anon;
revoke execute on function public.set_order_status(uuid, text) from public, anon;
grant execute on function public.next_order_number(uuid) to authenticated;
grant execute on function public.save_order(uuid, jsonb) to authenticated;
grant execute on function public.set_order_status(uuid, text) to authenticated;
