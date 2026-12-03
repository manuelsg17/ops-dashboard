-- Batería de permisos del programa de lealtad. Corre dentro de BEGIN…ROLLBACK: no deja rastro.
--   psql "$LOCAL_DB" -v ON_ERROR_STOP=1 -f supabase/tests/lealtad_rls.sql
-- Cada chequeo falla con una excepción si el resultado no es el esperado.
BEGIN;

-- La batería parte de tablas vacías (dentro de la transacción: el seed local no se pierde).
TRUNCATE public.lealtad_cierre, public.lealtad_unidades, public.lealtad_parks, public.lealtad_llamadas,
  public.lealtad_strikes, public.lealtad_mystery, public.lealtad_comunicaciones, public.lealtad_redes,
  public.lealtad_ufc, public.lealtad_manual, public.lealtad_landing, public.lealtad_comms_mes;

-- Datos de prueba (como postgres, sin RLS).
INSERT INTO public.lealtad_unidades (mes, clid, ciudad, partner, tipo, kam, ad) VALUES
  ('2026-11-01', '900000000001', 'Lima', 'ANDINA MOVILIDAD', 'agregador', 'Ana', 1200),
  ('2026-11-01', '900000000002', 'Lima', 'RUTA SUR', 'agregador', 'Beto', 300),
  ('2026-10-01', '900000000001', 'Lima', 'ANDINA MOVILIDAD', 'agregador', 'Ana', 1100);
INSERT INTO public.lealtad_llamadas (mes, clid, ciudad, llamadas_nuevos, conv_nuevos, llamadas_react, conv_react, estado)
  VALUES ('2026-11-01', '900000000002', 'Lima', 100, 10, 50, 5, 'enviado');
INSERT INTO public.lealtad_cierre (mes, cerrado_por, cerrado_at) VALUES ('2026-10-01', 'admin@local.test', now());
INSERT INTO public.user_permissions (user_id, permission) VALUES ('33333333-3333-3333-3333-333333333333', 'write:mystery');

CREATE TEMP TABLE _r (n int); GRANT ALL ON _r TO authenticated;
CREATE OR REPLACE FUNCTION pg_temp.como(uid text, rol text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', uid, 'email', coalesce(rol, 'sinrol') || '@local.test', 'role', 'authenticated',
    'app_metadata', CASE WHEN rol IS NULL THEN '{}'::json ELSE json_build_object('role', rol) END)::text, true);
END $$;
CREATE OR REPLACE FUNCTION pg_temp.esperar(nombre text, obtenido bigint, esperado bigint) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF obtenido IS DISTINCT FROM esperado THEN RAISE EXCEPTION 'FALLA %: % (esperado %)', nombre, obtenido, esperado; END IF;
  RAISE NOTICE 'ok  %', nombre;
END $$;
-- Ejecuta un SQL como el rol actual y devuelve el SQLSTATE ('' si no hubo error).
CREATE OR REPLACE FUNCTION pg_temp.err(q text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN EXECUTE q; RETURN ''; EXCEPTION WHEN OTHERS THEN RETURN SQLSTATE; END $$;
-- Ejecuta un UPDATE/DELETE como el rol actual y devuelve cuántas filas cambió (-1 si dio error).
CREATE OR REPLACE FUNCTION pg_temp.filas(q text) RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE n bigint; BEGIN EXECUTE q; GET DIAGNOSTICS n = ROW_COUNT; RETURN n; EXCEPTION WHEN OTHERS THEN RETURN -1; END $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pg_temp TO authenticated;

SET LOCAL role authenticated;

-- Partner (ANDINA = 900000000001)
SELECT pg_temp.como('44444444-4444-4444-4444-444444444444', 'partner');
SELECT pg_temp.esperar('partner ve solo sus unidades', (SELECT count(*) FROM lealtad_unidades), 2);
SELECT pg_temp.esperar('partner no ve llamadas ajenas', (SELECT count(*) FROM lealtad_llamadas), 0);
SELECT pg_temp.esperar('partner no ve landing', (SELECT count(*) FROM lealtad_landing), 0);
SELECT pg_temp.esperar('partner no escribe directo en llamadas',
  (SELECT CASE WHEN pg_temp.err($q$INSERT INTO lealtad_llamadas (mes, clid, ciudad, estado) VALUES ('2026-11-01','900000000001','Lima','validado')$q$) = '42501' THEN 1 ELSE 0 END), 1);
SELECT pg_temp.esperar('partner envía su reporte por la RPC',
  (SELECT CASE WHEN lealtad_enviar_llamadas('2026-11-01','900000000001','Lima',200,40,100,10,'https://drive.google.com/x',true) = 'enviado' THEN 1 ELSE 0 END), 1);
SELECT pg_temp.esperar('partner no envía por un CLID ajeno',
  (SELECT CASE WHEN pg_temp.err($q$SELECT lealtad_enviar_llamadas('2026-11-01','900000000002','Lima',1,0,1,0,'https://drive.google.com/x',true)$q$) = '42501' THEN 1 ELSE 0 END), 1);
SELECT pg_temp.esperar('partner no envía en mes cerrado',
  (SELECT CASE WHEN pg_temp.err($q$SELECT lealtad_enviar_llamadas('2026-10-01','900000000001','Lima',1,0,1,0,'https://drive.google.com/x',true)$q$) = '42501' THEN 1 ELSE 0 END), 1);
SELECT pg_temp.esperar('partner: conversiones > llamadas rechazadas',
  (SELECT CASE WHEN pg_temp.err($q$SELECT lealtad_enviar_llamadas('2026-11-01','900000000001','Lima',10,20,1,0,'https://drive.google.com/x',true)$q$) = '23514' THEN 1 ELSE 0 END), 1);
SELECT pg_temp.esperar('partner: enlace que no es de Drive rechazado',
  (SELECT CASE WHEN pg_temp.err($q$SELECT lealtad_enviar_llamadas('2026-11-01','900000000001','Lima',10,2,1,0,'https://evil.example/x',true)$q$) = '23514' THEN 1 ELSE 0 END), 1);
SELECT pg_temp.esperar('partner no cambia el estado a mano',
  pg_temp.filas($q$UPDATE lealtad_llamadas SET estado='validado'$q$), 0);
SELECT pg_temp.esperar('partner no carga Mystery',
  (SELECT CASE WHEN pg_temp.err($q$INSERT INTO lealtad_mystery (mes, clid, prueba, fecha, canal, respuestas, capturas, hub_nombre) VALUES ('2026-11-01','900000000001',1,'2026-11-10','WhatsApp','{}',ARRAY['a'],'Hub 1')$q$) = '42501' THEN 1 ELSE 0 END), 1);

-- Sin rol y rol desconocido: nada.
SELECT pg_temp.como('55555555-5555-5555-5555-555555555555', NULL);
SELECT pg_temp.esperar('sin rol no ve unidades', (SELECT count(*) FROM lealtad_unidades), 0);
SELECT pg_temp.esperar('sin rol no envía', (SELECT CASE WHEN pg_temp.err($q$SELECT lealtad_enviar_llamadas('2026-11-01','900000000001','Lima',1,0,1,0,'https://drive.google.com/x',true)$q$) = '42501' THEN 1 ELSE 0 END), 1);
SELECT pg_temp.como('55555555-5555-5555-5555-555555555555', 'inventado');
SELECT pg_temp.esperar('rol inventado no ve llamadas', (SELECT count(*) FROM lealtad_llamadas), 0);

-- Hub: ve unidades y escribe SUS pruebas; no ve llamadas ni landing; no escribe strikes.
SELECT pg_temp.como('66666666-6666-6666-6666-666666666666', 'hub');
SELECT pg_temp.esperar('hub ve todas las unidades', (SELECT count(*) FROM lealtad_unidades), 3);
SELECT pg_temp.esperar('hub no ve llamadas', (SELECT count(*) FROM lealtad_llamadas), 0);
SELECT pg_temp.esperar('hub guarda una prueba',
  (SELECT CASE WHEN pg_temp.err($q$INSERT INTO lealtad_mystery (mes, clid, prueba, fecha, canal, respuestas, capturas, hub_nombre) VALUES ('2026-11-01','900000000001',1,'2026-11-10','WhatsApp','{}',ARRAY['2026-11-01/900000000001/1/a.png'],'Hub 1')$q$) = '' THEN 1 ELSE 0 END), 1);
SELECT pg_temp.esperar('hub no guarda una prueba sin captura',
  (SELECT CASE WHEN pg_temp.err($q$INSERT INTO lealtad_mystery (mes, clid, prueba, fecha, canal, respuestas, hub_nombre) VALUES ('2026-11-01','900000000001',2,'2026-11-10','WhatsApp','{}','Hub 1')$q$) = '23514' THEN 1 ELSE 0 END), 1);
SELECT pg_temp.esperar('hub no firma como otro hub',
  (SELECT CASE WHEN pg_temp.err($q$INSERT INTO lealtad_mystery (mes, clid, prueba, fecha, canal, respuestas, capturas, hub_nombre, hub_user) VALUES ('2026-11-01','900000000002',1,'2026-11-10','WhatsApp','{}',ARRAY['x'],'Hub 2','77777777-7777-7777-7777-777777777777')$q$) = '42501' THEN 1 ELSE 0 END), 1);
SELECT pg_temp.esperar('hub no prueba en mes cerrado',
  (SELECT CASE WHEN pg_temp.err($q$INSERT INTO lealtad_mystery (mes, clid, prueba, fecha, canal, respuestas, capturas, hub_nombre) VALUES ('2026-10-01','900000000001',1,'2026-10-10','WhatsApp','{}',ARRAY['x'],'Hub 1')$q$) = '42501' THEN 1 ELSE 0 END), 1);
SELECT pg_temp.esperar('hub no escribe strikes',
  (SELECT CASE WHEN pg_temp.err($q$INSERT INTO lealtad_strikes (mes, clid, ciudad, strikes) VALUES ('2026-11-01','900000000001','Lima',0)$q$) = '42501' THEN 1 ELSE 0 END), 1);
-- Otro hub no puede editar la prueba del primero.
SELECT pg_temp.como('77777777-7777-7777-7777-777777777777', 'hub');
SELECT pg_temp.esperar('hub no edita la prueba de otro hub',
  pg_temp.filas($q$UPDATE lealtad_mystery SET calidad = 0 WHERE prueba = 1$q$), 0);

-- Viewer con permiso write:mystery puede cargar pruebas, pero no validar llamadas.
SELECT pg_temp.como('33333333-3333-3333-3333-333333333333', 'viewer');
SELECT pg_temp.esperar('viewer con write:mystery guarda prueba',
  (SELECT CASE WHEN pg_temp.err($q$INSERT INTO lealtad_mystery (mes, clid, prueba, fecha, canal, respuestas, capturas, hub_nombre) VALUES ('2026-11-01','900000000002',1,'2026-11-10','WhatsApp','{}',ARRAY['x'],'Hub 3')$q$) = '' THEN 1 ELSE 0 END), 1);
SELECT pg_temp.esperar('viewer no valida llamadas',
  pg_temp.filas($q$UPDATE lealtad_llamadas SET estado='validado'$q$), 0);

-- KAM: valida un reporte enviado, pide corrección con nota, registra strikes; no cierra el mes.
SELECT pg_temp.como('22222222-2222-2222-2222-222222222222', 'kam');
SELECT pg_temp.esperar('kam ve todas las llamadas', (SELECT count(*) FROM lealtad_llamadas), 2);
SELECT pg_temp.esperar('kam valida',
  pg_temp.filas($q$UPDATE lealtad_llamadas SET estado='validado' WHERE clid='900000000002'$q$), 1);
SELECT pg_temp.esperar('la validación queda firmada por el KAM',
  (SELECT count(*) FROM lealtad_llamadas WHERE clid='900000000002' AND validado_por='kam@local.test' AND validado_at IS NOT NULL), 1);
SELECT pg_temp.esperar('kam no pide corrección sin nota',
  (SELECT CASE WHEN pg_temp.err($q$UPDATE lealtad_llamadas SET estado='corregir' WHERE clid='900000000001'$q$) = '22023' THEN 1 ELSE 0 END), 1);
SELECT pg_temp.esperar('kam registra strikes',
  (SELECT CASE WHEN pg_temp.err($q$INSERT INTO lealtad_strikes (mes, clid, ciudad, strikes) VALUES ('2026-11-01','900000000001','Lima',1)$q$) = '' THEN 1 ELSE 0 END), 1);
SELECT pg_temp.esperar('kam no escribe en mes cerrado',
  (SELECT CASE WHEN pg_temp.err($q$INSERT INTO lealtad_strikes (mes, clid, ciudad, strikes) VALUES ('2026-10-01','900000000001','Lima',1)$q$) = '42501' THEN 1 ELSE 0 END), 1);
SELECT pg_temp.esperar('kam carga Comms del mes a mano',
  (SELECT CASE WHEN pg_temp.err($q$INSERT INTO lealtad_comms_mes (mes, clid, total) VALUES ('2026-11-01','900000000001',95)$q$) = '' THEN 1 ELSE 0 END), 1);
SELECT pg_temp.esperar('kam no carga Comms en mes cerrado',
  (SELECT CASE WHEN pg_temp.err($q$INSERT INTO lealtad_comms_mes (mes, clid, total) VALUES ('2026-10-01','900000000001',95)$q$) = '42501' THEN 1 ELSE 0 END), 1);
SELECT pg_temp.esperar('kam carga UFC a mano',
  (SELECT CASE WHEN pg_temp.err($q$INSERT INTO lealtad_ufc (mes, clid, ciudad, total_ufc) VALUES ('2026-11-01','900000000001','Lima',300)$q$) = '' THEN 1 ELSE 0 END), 1);
SELECT pg_temp.esperar('kam no cierra el mes',
  (SELECT CASE WHEN pg_temp.err($q$INSERT INTO lealtad_cierre (mes, cerrado_por, cerrado_at) VALUES ('2026-11-01','kam',now())$q$) = '42501' THEN 1 ELSE 0 END), 1);
SELECT pg_temp.esperar('kam marca metas revisadas',
  (SELECT CASE WHEN pg_temp.err($q$INSERT INTO lealtad_cierre (mes, metas_revisadas_por, metas_revisadas_at) VALUES ('2026-11-01','kam',now())$q$) = '' THEN 1 ELSE 0 END), 1);
SELECT pg_temp.esperar('kam no reabre un mes cerrado',
  pg_temp.filas($q$UPDATE lealtad_cierre SET cerrado_at = NULL WHERE mes = '2026-10-01'$q$), 0);

-- Partner: una vez validado, no puede reenviar.
SELECT pg_temp.como('44444444-4444-4444-4444-444444444444', 'partner');
RESET role; UPDATE lealtad_llamadas SET estado = 'validado' WHERE clid = '900000000001'; SET LOCAL role authenticated;
SELECT pg_temp.esperar('partner no reenvía un reporte validado',
  (SELECT CASE WHEN pg_temp.err($q$SELECT lealtad_enviar_llamadas('2026-11-01','900000000001','Lima',1,0,1,0,'https://drive.google.com/x',true)$q$) = '42501' THEN 1 ELSE 0 END), 1);

SET LOCAL role authenticated;
-- Comms: el partner lo reporta por RPC (solo lo suyo), el KAM valida o pide corrección.
RESET role;
DELETE FROM lealtad_comms_mes WHERE mes = '2026-11-01';
INSERT INTO lealtad_comms_mes (mes, clid, total, fuente, estado) VALUES ('2026-11-01','900000000002',40,'partner','enviado');
SET LOCAL role authenticated;
SELECT pg_temp.como('44444444-4444-4444-4444-444444444444', 'partner');
SELECT pg_temp.esperar('partner no lee Comms de otro partner', (SELECT count(*) FROM lealtad_comms_mes), 0);
SELECT pg_temp.esperar('partner no escribe Comms directo',
  (SELECT CASE WHEN pg_temp.err($q$INSERT INTO lealtad_comms_mes (mes, clid, total) VALUES ('2026-11-01','900000000001',95)$q$) = '42501' THEN 1 ELSE 0 END), 1);
SELECT pg_temp.esperar('partner no reporta Comms de un CLID ajeno',
  (SELECT CASE WHEN pg_temp.err($q$SELECT lealtad_enviar_comms('2026-11-01','900000000002',99,'https://drive.google.com/x',true)$q$) = '42501' THEN 1 ELSE 0 END), 1);
SELECT pg_temp.esperar('partner no envía Comms sin total',
  (SELECT CASE WHEN pg_temp.err($q$SELECT lealtad_enviar_comms('2026-11-01','900000000001',NULL,'https://drive.google.com/x',true)$q$) = '22023' THEN 1 ELSE 0 END), 1);
SELECT pg_temp.esperar('partner guarda borrador de Comms',
  (SELECT CASE WHEN pg_temp.err($q$SELECT lealtad_enviar_comms('2026-11-01','900000000001',NULL,'',false)$q$) = '' THEN 1 ELSE 0 END), 1);
SELECT pg_temp.esperar('partner envía su Comms',
  (SELECT CASE WHEN pg_temp.err($q$SELECT lealtad_enviar_comms('2026-11-01','900000000001',95,'https://drive.google.com/x',true)$q$) = '' THEN 1 ELSE 0 END), 1);
SELECT pg_temp.esperar('partner lee solo su Comms', (SELECT count(*) FROM lealtad_comms_mes WHERE estado = 'enviado' AND fuente = 'partner'), 1);
SELECT pg_temp.esperar('partner no reporta Comms en mes cerrado',
  (SELECT CASE WHEN pg_temp.err($q$SELECT lealtad_enviar_comms('2026-10-01','900000000001',95,'https://drive.google.com/x',true)$q$) = '42501' THEN 1 ELSE 0 END), 1);
SELECT pg_temp.como('22222222-2222-2222-2222-222222222222', 'kam');
SELECT pg_temp.esperar('kam no pide corrección de Comms sin nota',
  (SELECT CASE WHEN pg_temp.err($q$UPDATE lealtad_comms_mes SET estado = 'corregir' WHERE mes = '2026-11-01' AND clid = '900000000001'$q$) = '22023' THEN 1 ELSE 0 END), 1);
SELECT pg_temp.esperar('kam valida el Comms del partner',
  pg_temp.filas($q$UPDATE lealtad_comms_mes SET estado = 'validado' WHERE mes = '2026-11-01' AND clid = '900000000001'$q$), 1);
SELECT pg_temp.esperar('validado_por queda registrado',
  (SELECT count(*) FROM lealtad_comms_mes WHERE clid = '900000000001' AND validado_por = 'kam@local.test'), 1);
SELECT pg_temp.como('44444444-4444-4444-4444-444444444444', 'partner');
SELECT pg_temp.esperar('partner no reenvía Comms validado',
  (SELECT CASE WHEN pg_temp.err($q$SELECT lealtad_enviar_comms('2026-11-01','900000000001',200,'https://drive.google.com/y',true)$q$) = '42501' THEN 1 ELSE 0 END), 1);
SELECT pg_temp.como('33333333-3333-3333-3333-333333333333', 'viewer');
SELECT pg_temp.esperar('viewer no carga Comms',
  (SELECT CASE WHEN pg_temp.err($q$INSERT INTO lealtad_comms_mes (mes, clid, total) VALUES ('2026-11-01','900000000002',5)$q$) = '42501' THEN 1 ELSE 0 END), 1);

-- Admin: cierra el mes y lo reabre.
SELECT pg_temp.como('11111111-1111-1111-1111-111111111111', 'admin');
SELECT pg_temp.esperar('admin cierra noviembre',
  pg_temp.filas($q$UPDATE lealtad_cierre SET cerrado_at = now(), cerrado_por = 'admin' WHERE mes = '2026-11-01'$q$), 1);
SELECT pg_temp.esperar('admin reabre octubre',
  pg_temp.filas($q$UPDATE lealtad_cierre SET cerrado_at = NULL WHERE mes = '2026-10-01'$q$), 1);

-- Sin sesión (anon): nada.
SET LOCAL role anon;
SELECT pg_temp.esperar('anon no ve unidades',
  (SELECT CASE WHEN pg_temp.err('SELECT 1 FROM public.lealtad_unidades') IN ('42501', '') THEN 1 ELSE 0 END), 1);

RESET role;
SELECT pg_temp.esperar('auditoría registró los cambios', (SELECT least(count(*), 1) FROM audit_log WHERE table_name LIKE 'lealtad_%'), 1);
ROLLBACK;
