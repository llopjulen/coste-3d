-- ==================================================================
-- Tests del plan, las personas, la flota y los presupuestos online
-- (docs/NUBE.md, docs/TALLER.md). Se ejecutan con `supabase test db`.
-- Mismas personas que workspaces.test.sql: A jefe, M encargado y O operario
-- del Taller 1; B jefe del Taller 2; N, invitada, sin taller.
-- ==================================================================
begin;
create extension if not exists pgtap with schema extensions;
select plan(76);

create temp table fx (k text primary key, v text) on commit drop;
grant all on fx to authenticated, anon;

insert into auth.users (id, email, email_confirmed_at) values
  ('11111111-1111-4111-8111-111111111111', 'a@test.local', now()),
  ('22222222-2222-4222-8222-222222222222', 'm@test.local', now()),
  ('33333333-3333-4333-8333-333333333333', 'o@test.local', now()),
  ('44444444-4444-4444-8444-444444444444', 'b@test.local', now()),
  ('66666666-6666-4666-8666-666666666666', 'N@test.local', now());
insert into public.workspaces (id, name, owner_id) values
  ('a1000000-0000-4000-8000-000000000001', 'Taller A', '11111111-1111-4111-8111-111111111111'),
  ('a2000000-0000-4000-8000-000000000002', 'Taller B', '44444444-4444-4444-8444-444444444444');
insert into public.memberships (workspace_id, user_id, role) values
  ('a1000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'owner'),
  ('a1000000-0000-4000-8000-000000000001', '22222222-2222-4222-8222-222222222222', 'manager'),
  ('a1000000-0000-4000-8000-000000000001', '33333333-3333-4333-8333-333333333333', 'operator'),
  ('a2000000-0000-4000-8000-000000000002', '44444444-4444-4444-8444-444444444444', 'owner');

-- ------------------------------------------------------------------ 1. El plan
select is(public.has_plan('a1000000-0000-4000-8000-000000000001'), true, 'recién creado: en prueba');
set local role authenticated;
set local request.jwt.claims to '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}';
select lives_ok($$ insert into public.quotes (workspace_id, id, payload) values ('a1000000-0000-4000-8000-000000000001', 1, '{}') $$, 'en prueba se puede escribir');
select throws_ok($$ insert into public.subscriptions (workspace_id, status) values ('a1000000-0000-4000-8000-000000000001', 'active') $$, '42501', null, 'nadie se regala el plan');
select throws_ok($$ update public.trials set started_at = now() $$, '42501', null, 'ni reinicia su prueba');
select throws_ok($$ select public.apply_subscription('a1000000-0000-4000-8000-000000000001', 'c', 's', 'active', null, false, now()) $$, '42501', null, 'apply_subscription no es para la web');
select is(public.workspace_status('a1000000-0000-4000-8000-000000000001') ->> 'hasPlan', 'true', 'workspace_status dice que hay plan');
select throws_ok($$ select public.workspace_status('a2000000-0000-4000-8000-000000000002') $$, '42501', null, 'no se mira el plan de otro taller');

reset role;
update public.trials set started_at = now() - interval '15 days';
select is(public.has_plan('a1000000-0000-4000-8000-000000000001'), false, 'a los 15 días se acaba la prueba');
insert into public.workspaces (id, name, owner_id) values ('a3000000-0000-4000-8000-000000000003', 'Truco', '11111111-1111-4111-8111-111111111111');
select is(public.has_plan('a3000000-0000-4000-8000-000000000003'), false, 'otro taller no da otra prueba');
set local role authenticated;
select is((select count(*)::int from public.quotes), 1, 'sin plan se sigue leyendo');
select throws_ok($$ insert into public.quotes (workspace_id, id, payload) values ('a1000000-0000-4000-8000-000000000001', 2, '{}') $$, '42501', null, 'sin plan no se crea');
select throws_ok($$ update public.quotes set payload = '{"x":1}' where id = 1 $$, '42501', null, 'sin plan no se edita');
select throws_ok($$ insert into public.customers (id, workspace_id, name) values (gen_random_uuid(), 'a1000000-0000-4000-8000-000000000001', 'X') $$, '42501', null, 'sin plan no se crean clientes');
select throws_ok($$ select public.next_order_number('a1000000-0000-4000-8000-000000000001') $$, '42501', null, 'ni números de pedido');
select throws_ok($$ insert into public.quote_links (workspace_id, payload, expires_at) values ('a1000000-0000-4000-8000-000000000001', '{}', now() + interval '1 day') $$, '42501', null, 'ni enlaces');
select lives_ok($$ delete from public.quotes where id = 1 $$, 'sin plan se puede borrar lo propio');

reset role;
set local role service_role;
select lives_ok($$ select public.apply_subscription('a1000000-0000-4000-8000-000000000001', 'cus', 'sub1', 'active', now() + interval '30 days', false, '2026-12-20') $$, 'el webhook activa el plan');
reset role;
select is(public.has_plan('a1000000-0000-4000-8000-000000000001'), true, 'ya hay plan');
select public.apply_subscription('a1000000-0000-4000-8000-000000000001', 'cus', 'sub1', 'canceled', now(), false, '2026-12-19');
select is((select status from public.subscriptions where workspace_id = 'a1000000-0000-4000-8000-000000000001'), 'active', 'un aviso viejo que llega tarde no pisa al nuevo');
select public.apply_subscription('a1000000-0000-4000-8000-000000000001', 'cus', 'sub0', 'canceled', now(), false, '2026-12-22');
select is((select status from public.subscriptions where workspace_id = 'a1000000-0000-4000-8000-000000000001'), 'active', 'cancelar otra suscripción no apaga la que funciona');
select lives_ok($$ select public.apply_subscription(gen_random_uuid(), 'c', 'zz', 'active', null, false, now()) $$, 'un aviso de un taller borrado no falla');
update public.subscriptions set current_period_end = now() - interval '8 days';
select is(public.has_plan('a1000000-0000-4000-8000-000000000001'), false, 'pasados 7 días del fin sin renovar, se acaba');
update public.subscriptions set current_period_end = now() + interval '30 days';

-- ------------------------------------------------------------------ 2. Invitar y aceptar
set local role authenticated;
select lives_ok($$ insert into fx select 'inv', public.create_invitation('a1000000-0000-4000-8000-000000000001', ' n@TEST.local ', 'operator') $$, 'A invita a N');
select is((select length(v) from fx where k = 'inv'), 64, 'el token es largo');
select is((select email from public.invitations where accepted_at is null), 'n@test.local', 'el correo se guarda limpio');
reset role;
select isnt((select token_hash from public.invitations), (select v from fx where k = 'inv'), 'en la tabla está la huella, no el token');
set local role authenticated;
select throws_ok($$ select public.create_invitation('a1000000-0000-4000-8000-000000000001', 'x@test.local', 'owner') $$, '23514', null, 'no se invita como jefe');
select throws_ok($$ select public.create_invitation('a1000000-0000-4000-8000-000000000001', 'nada', 'operator') $$, '22023', null, 'un correo sin arroba se rechaza');
set local request.jwt.claims to '{"sub":"22222222-2222-4222-8222-222222222222","role":"authenticated"}';
select throws_ok($$ select public.create_invitation('a1000000-0000-4000-8000-000000000001', 'x@test.local', 'operator') $$, '42501', null, 'el encargado no invita');
set local request.jwt.claims to '{"sub":"44444444-4444-4444-8444-444444444444","role":"authenticated"}';
select throws_ok($$ select public.accept_invitation((select v from fx where k = 'inv')) $$, '42501', null, 'B no puede usar la invitación de N');
set local request.jwt.claims to '{"sub":"66666666-6666-4666-8666-666666666666","role":"authenticated"}';
select throws_ok($$ select public.accept_invitation('inventado') $$, '42501', null, 'un token inventado no vale');
reset role;
update auth.users set email_confirmed_at = null where id = '66666666-6666-4666-8666-666666666666';
set local role authenticated;
select throws_ok($$ select public.accept_invitation((select v from fx where k = 'inv')) $$, '42501', null, 'con el correo sin confirmar no se entra');
reset role;
update auth.users set email_confirmed_at = now() where id = '66666666-6666-4666-8666-666666666666';
set local role authenticated;
select is(public.accept_invitation((select v from fx where k = 'inv')), 'a1000000-0000-4000-8000-000000000001'::uuid, 'N acepta y recibe el taller');
select is((select role from public.memberships where user_id = '66666666-6666-4666-8666-666666666666'), 'operator', 'con el rol invitado');
select throws_ok($$ select public.accept_invitation((select v from fx where k = 'inv')) $$, '42501', null, 'la invitación es de un solo uso');
select is((select count(*)::int from public.list_members('a1000000-0000-4000-8000-000000000001')), 4, 'N ve a sus 3 compañeros y a sí misma');
select is((select count(*)::int from public.list_members('a2000000-0000-4000-8000-000000000002')), 0, 'y no a los de otro taller');
select throws_ok($$ select public.set_member_role('a1000000-0000-4000-8000-000000000001', '66666666-6666-4666-8666-666666666666', 'manager') $$, '42501', null, 'N no se asciende');
select throws_ok($$ select public.remove_member('a1000000-0000-4000-8000-000000000001', '33333333-3333-4333-8333-333333333333') $$, '42501', null, 'N no echa a nadie');
set local request.jwt.claims to '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}';
select lives_ok($$ select public.create_invitation('a1000000-0000-4000-8000-000000000001', 'q@test.local', 'operator') $$, 'A llena la quinta plaza');
select throws_ok($$ select public.create_invitation('a1000000-0000-4000-8000-000000000001', 'r@test.local', 'operator') $$, '54000', null, 'la sexta no cabe');
select lives_ok($$ select public.create_invitation('a1000000-0000-4000-8000-000000000001', 'q@test.local', 'manager') $$, 'reinvitar al mismo correo reutiliza su plaza');
select public.set_member_role('a1000000-0000-4000-8000-000000000001', '66666666-6666-4666-8666-666666666666', 'manager');
select is((select role from public.memberships where user_id = '66666666-6666-4666-8666-666666666666'), 'manager', 'A asciende a N');
select public.remove_member('a1000000-0000-4000-8000-000000000001', '66666666-6666-4666-8666-666666666666');
select public.remove_member('a1000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111');
select is((select count(*)::int from public.memberships), 3, 'A quita a N; al jefe no se le puede quitar');
select throws_ok($$ select public.delete_my_workspaces() $$, '55000', null, 'A no borra su cuenta con gente dentro');

-- ------------------------------------------------------------------ 3. Vincular un agente y subir estado
reset role;
set local role anon;
set local request.jwt.claims to '{"role":"anon"}';
insert into fx select 'pair', public.agent_pair_start('PC del taller')::text;
select matches((select v::jsonb ->> 'userCode' from fx where k = 'pair'), '^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$', 'código corto sin letras confusas');
select is(public.agent_pair_poll((select v::jsonb ->> 'deviceCode' from fx where k = 'pair')) ->> 'status', 'pending', 'aún sin confirmar');
select throws_ok($$ select * from public.pairings $$, '42501', null, 'los códigos no se pueden leer');
reset role;
set local role authenticated;
set local request.jwt.claims to '{"sub":"33333333-3333-4333-8333-333333333333","role":"authenticated"}';
select throws_ok($$ select public.agent_pair_confirm('a1000000-0000-4000-8000-000000000001', (select v::jsonb ->> 'userCode' from fx where k = 'pair')) $$, '42501', null, 'el operario no vincula');
set local request.jwt.claims to '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}';
select throws_ok($$ select public.agent_pair_confirm('a1000000-0000-4000-8000-000000000001', 'AAAA-AAAA') $$, '22023', null, 'un código inventado no vale');
select is(public.agent_pair_confirm('a1000000-0000-4000-8000-000000000001', lower((select v::jsonb ->> 'userCode' from fx where k = 'pair'))), 'PC del taller', 'A lo confirma, aunque escriba en minúsculas');
reset role;
set local role anon;
insert into fx select 'agent', public.agent_pair_poll((select v::jsonb ->> 'deviceCode' from fx where k = 'pair')) ->> 'token';
select is((select length(v) from fx where k = 'agent'), 64, 'el agente recibe su token');
select is(public.agent_pair_poll((select v::jsonb ->> 'deviceCode' from fx where k = 'pair')) ->> 'status', 'expired', 'y el código ya no sirve');
insert into fx values ('printers', '[{"id":"p1s","name":"P1S","brand":"bambu","model":"P1S","connection":"online","state":"printing","job":{"name":"Llavero","progress":0.4},"temps":{"nozzle":220,"bed":60},"host":"192.168.1.50","serial":"01P00A"}]'),
  ('jobs', '[{"id":"j1","printerId":"p1s","name":"Llavero","startedAt":"2026-12-21T10:00:00Z","startedApprox":false,"endedAt":null,"outcome":null},{"id":"j9","printerId":"no-existe","name":"X","startedAt":"2026-12-21T10:00:00Z"}]');
select is(public.agent_push((select v from fx where k = 'agent'), (select v::jsonb from fx where k = 'printers'), (select v::jsonb from fx where k = 'jobs')) ->> 'status', 'ok', 'el agente sube su estado');
select is(public.agent_push((select v from fx where k = 'agent'), '[]', '[]') ->> 'status', 'too-fast', 'dos envíos seguidos: demasiado rápido');
select is(public.agent_push('otro', '[]', '[]') ->> 'status', 'revoked', 'un token inventado no escribe');
select throws_ok($$ select * from public.printers $$, '42501', null, 'y con anon no se lee nada');
reset role;
select ok((select status::text !~ '192.168|01P00A' from public.printer_status), 'la IP y la serie no se guardan aunque lleguen');
update public.agents set last_seen_at = null;
select public.agent_push((select v from fx where k = 'agent'), (select v::jsonb from fx where k = 'printers'),
  '[{"id":"j1","printerId":"p1s","name":"Llavero","startedAt":"2026-12-21T10:00:00Z","endedAt":"2026-12-21T11:00:00Z","outcome":"finished","realMinutes":60}]');
select is((select outcome from public.jobs), 'finished', 'reenviar un trabajo lo actualiza y no lo duplica');
select is((select count(*)::int from public.printers), 1, 'ni la impresora');
set local role authenticated;
set local request.jwt.claims to '{"sub":"33333333-3333-4333-8333-333333333333","role":"authenticated"}';
select is((select count(*)::int from public.printer_status), 1, 'el operario ve las impresoras');
select is((select count(id)::int from public.agents), 0, 'pero no los agentes');
select throws_ok($$ insert into public.jobs (printer_id, job_id, workspace_id, started_at) select id, 'falso', workspace_id, now() from public.printers $$, '42501', null, 'nadie inventa trabajos desde la web');
set local request.jwt.claims to '{"sub":"44444444-4444-4444-8444-444444444444","role":"authenticated"}';
select is((select count(*)::int from public.printers) + (select count(*)::int from public.jobs), 0, 'B no ve la flota de A');
select public.revoke_agent((select id from public.agents limit 1));
reset role;
select is((select revoked_at from public.agents), null, 'ni puede desvincularla');
set local role authenticated;
set local request.jwt.claims to '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}';
select public.revoke_agent((select id from public.agents limit 1));
select isnt((select revoked_at from public.agents), null, 'A desvincula el agente');
reset role;
set local role anon;
select is(public.agent_push((select v from fx where k = 'agent'), '[]', '[]') ->> 'status', 'revoked', 'desvinculado: su token ya no vale');

-- ------------------------------------------------------------------ 4. Presupuesto online
reset role;
set local role authenticated;
set local request.jwt.claims to '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}';
select lives_ok($$ insert into public.quote_links (workspace_id, customer_name, payload, expires_at) values ('a1000000-0000-4000-8000-000000000001', 'Bar Pepe', '{"total":25}', now() + interval '30 days') $$, 'A crea un enlace');
select throws_ok($$ insert into public.quote_links (workspace_id, payload, expires_at) values ('a1000000-0000-4000-8000-000000000001', '{"total":25,"cost":3}', now() + interval '30 days') $$, '23514', null, 'un payload con costes se rechaza');
select throws_ok($$ update public.quote_links set status = 'accepted' $$, '42501', null, 'el taller no puede aceptar por el cliente');
insert into fx select 'link', token from public.quote_links;
set local request.jwt.claims to '{"sub":"33333333-3333-4333-8333-333333333333","role":"authenticated"}';
select is((select count(*)::int from public.quote_links), 0, 'el operario no ve los enlaces');
reset role;
set local role anon;
set local request.jwt.claims to '{"role":"anon"}';
select is(public.open_quote((select v from fx where k = 'link')) -> 'payload' ->> 'total', '25', 'el cliente lo abre sin cuenta');
select is(public.open_quote('inventado'), null, 'un enlace inventado no enseña nada');
select throws_ok($$ select public.answer_quote((select v from fx where k = 'link'), true, '  ', '') $$, '22023', null, 'para aceptar hay que poner el nombre');
select is(public.answer_quote((select v from fx where k = 'link'), true, 'Pepe', 'En azul'), 'accepted', 'el cliente acepta');
select throws_ok($$ select public.answer_quote((select v from fx where k = 'link'), false, 'Pepe', '') $$, '55000', null, 'y no puede cambiarlo después');

select * from finish();
rollback;
