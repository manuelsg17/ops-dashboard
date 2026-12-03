-- ============================================================================
-- DATOS SINTETICOS del Programa de lealtad para el entorno local (NOVIEMBRE 2026).
-- NADA de esto es real. Se aplica DESPUES de seed.sql y seed_synthetic.sql:
--   psql <local> -f supabase/seed_lealtad.sql        (idempotente: se puede repetir)
--
-- Como el seed sintetico termina en septiembre, primero se crea un NOVIEMBRE de
-- rendimiento mensual y de metas a partir de septiembre (con variacion por cuenta),
-- para que Performance salga distinto en cada partner. Despues se prepara el mes con
-- la misma RPC que usa la app y se cargan insumos de ejemplo en todos los estados.
-- ============================================================================

-- 1) Rendimiento mensual de noviembre: copia de septiembre con factor 0,80-1,24 por cuenta.
do $$
declare lista text; sel text;
begin
  select string_agg(quote_ident(column_name), ',' order by ordinal_position),
         string_agg(case
           when column_name = 'mes' then '''2026-11'''
           when column_name in ('active_drivers','new_from_partner','new_from_service','reactivated','supply_hours','trips','gmv','commission','new_drivers')
             then format('round(%I * (0.80 + (abs(hashtext(clid || city)) %% 45) / 100.0), 2)', column_name)
           else quote_ident(column_name) end, ',' order by ordinal_position)
    into lista, sel
    from information_schema.columns
   where table_schema = 'public' and table_name = 'rendimiento_mensual' and column_name <> 'id';
  execute format('insert into public.rendimiento_mensual (%s) select %s from public.rendimiento_mensual where mes = %L on conflict (clid, city, mes, db_id) do nothing',
                 lista, sel, '2026-09');
end $$;

-- 2) Metas de NOVIEMBRE 2026: las de septiembre.
do $$
declare lista text; sel text;
begin
  select string_agg(quote_ident(column_name), ',' order by ordinal_position),
         string_agg(case when column_name = 'mes' then '''NOVIEMBRE''' else quote_ident(column_name) end, ',' order by ordinal_position)
    into lista, sel
    from information_schema.columns
   where table_schema = 'public' and table_name = 'metas' and column_name not in ('id', 'created_at');
  execute format('insert into public.metas (%s) select %s from public.metas where mes = %L and mes_year = 2026 on conflict (clid, city, mes, mes_year) do nothing',
                 lista, sel, 'SEPTIEMBRE');
end $$;

-- 3) Preparar el mes con la RPC real (necesita un JWT de KAM/admin: se simula dentro de la transaccion).
begin;
select set_config('request.jwt.claims', '{"role":"authenticated","email":"admin@local.test","app_metadata":{"role":"admin"}}', true);
select public.lealtad_preparar_mes('2026-11-01');
commit;

-- Dos cuentas Fleet para poder ver Strikes (el seed local casi no tiene Fleet puro) y un contacto por partner.
update public.lealtad_unidades set tipo = 'fleet'
 where mes = '2026-11-01' and (clid, ciudad) in (select clid, ciudad from public.lealtad_unidades where mes = '2026-11-01' order by ad asc limit 2);
update public.lealtad_unidades set contacto_ms = '+51 900 ' || lpad((abs(hashtext(clid)) % 1000000)::text, 6, '0')
 where mes = '2026-11-01' and contacto_ms is null;

-- 4) Parks y comunicaciones (los parks son por CLID; las comunicaciones, por db_id y fecha).
insert into public.lealtad_parks (clid, db_id, ciudad, cuenta_comms)
select distinct r.clid, r.db_id, r.city, true
  from public.rendimiento_mensual r
 where r.mes = '2026-11' and r.db_id is not null
on conflict (clid, db_id) do nothing;

delete from public.lealtad_comunicaciones where id_envio like 'sint-%';
insert into public.lealtad_comunicaciones (db_id, id_envio, fecha, titulo, destinatarios, vistas)
select p.db_id, 'sint-' || p.db_id || '-' || g, date '2026-11-01' + ((g * 3 + abs(hashtext(p.db_id)) % 5) % 30),
       'Comunicado sintetico ' || g, 100 + (abs(hashtext(p.db_id || g)) % 400), 20 + (abs(hashtext(g || p.db_id)) % 200)
  from public.lealtad_parks p
  cross join generate_series(1, 80) as g
 where g <= 10 + abs(hashtext(p.db_id)) % 70      -- entre 10 y 79 comunicaciones por park
on conflict (db_id, id_envio) do nothing;

-- 5) Reportes de llamadas en todos los estados (solo agregadores).
with u as (
  select *, row_number() over (order by clid, ciudad) as n
    from public.lealtad_unidades where mes = '2026-11-01' and tipo = 'agregador'
)
insert into public.lealtad_llamadas (mes, clid, ciudad, llamadas_nuevos, conv_nuevos, llamadas_react, conv_react, drive_url, estado, nota_kam,
                                     enviado_por, enviado_at, validado_por, validado_at)
select mes, clid, ciudad,
       (ad * 0.30)::int + (n % 7), ((ad * 0.30)::int + (n % 7)) * (20 + (n % 4) * 8) / 100,
       (ad * 0.20)::int + (n % 5), ((ad * 0.20)::int + (n % 5)) * (10 + (n % 3) * 6) / 100,
       'https://drive.google.com/drive/folders/sintetico-' || clid,
       case n % 6 when 0 then 'validado' when 1 then 'validado' when 2 then 'enviado' when 3 then 'corregir' when 4 then 'borrador' end,
       case when n % 6 = 3 then 'Falta el enlace con las grabaciones de reactivados.' end,
       case when n % 6 in (0, 1, 2, 3) then 'partner@local.test' end, case when n % 6 in (0, 1, 2, 3) then now() - interval '3 days' end,
       case when n % 6 in (0, 1) then 'kam@local.test' end, case when n % 6 in (0, 1) then now() - interval '1 day' end
  from u
 where n % 6 <> 5          -- uno de cada seis sin reporte
on conflict (mes, clid, ciudad) do nothing;

-- 6) Strikes de las cuentas Fleet, UFC de todas y categorias manuales de ejemplo.
insert into public.lealtad_strikes (mes, clid, ciudad, strikes, nota)
select mes, clid, ciudad, (row_number() over (order by clid) - 1)::int % 4, 'Dato sintetico'
  from public.lealtad_unidades where mes = '2026-11-01' and tipo = 'fleet'
on conflict (mes, clid, ciudad) do nothing;

insert into public.lealtad_ufc (mes, clid, ciudad, total_ufc, fuente)
select mes, clid, ciudad, round(coalesce(ad, 0) * (0.15 + (abs(hashtext(clid || ciudad)) % 60) / 100.0))::int, 'sintetico'
  from public.lealtad_unidades where mes = '2026-11-01'
on conflict (mes, clid, ciudad) do nothing;

insert into public.lealtad_manual (mes, clid, ciudad, pilar, cat, nota)
select mes, clid, ciudad, 'social', 'plata', 'Puesta a mano (sintetico)'
  from public.lealtad_unidades where mes = '2026-11-01' order by clid, ciudad limit 2
on conflict (mes, clid, ciudad, pilar) do nothing;

-- 7) Redes sociales: un puntaje por partner (los nombres sin cruzar los maneja la ingesta, no esta tabla).
insert into public.lealtad_redes (mes, clid, red, url, score, comentario_ia)
select distinct on (clid) mes, clid, 'Facebook', 'https://example.test/sintetico/' || clid, 30 + (abs(hashtext(clid)) % 60), 'Comentario sintetico'
  from public.lealtad_unidades where mes = '2026-11-01'
on conflict (mes, clid, red) do nothing;

-- 8) Mystery Shopper: tres pruebas completas en un partner, dos en otro y una en un tercero (las capturas son rutas
--    de ejemplo: no existen en el bucket; para probar la subida real usa el hub desde la app).
with c as (select clid, row_number() over (order by clid) as n from (select distinct clid from public.lealtad_unidades where mes = '2026-11-01') x)
insert into public.lealtad_mystery (mes, clid, prueba, fecha, canal, contacto, respuestas, minutos, puntos_tiempo, calidad, nota, feedback, capturas, hub_nombre, hub_user)
select '2026-11-01', c.clid, g, date '2026-11-05' + g * 4, 'WhatsApp', '+51 900 000000',
       jsonb_build_object('p1', jsonb_build_object('horaEnvio', '10:00', 'horaResp', '10:' || lpad((4 + g * 3)::text, 2, '0'), 'min', (4 + g * 3)::text, 'si', true, 'noResp', false, 'noRel', false, 'criterios', jsonb_build_array(true, true, g <> 2, g = 1)),
                          'usaP2', false, 'cero', null),
       4 + g * 3, case when 4 + g * 3 <= 5 then 50 when 4 + g * 3 <= 15 then 35 else 25 end,
       case g when 1 then 50 when 2 then 20 else 40 end,
       (case when 4 + g * 3 <= 5 then 50 when 4 + g * 3 <= 15 then 35 else 25 end) + (case g when 1 then 50 when 2 then 20 else 40 end),
       'Comentario sintetico de la prueba ' || g, array['2026-11-01/' || c.clid || '/' || g || '/sintetica.png'],
       'Hub ' || g, '66666666-6666-6666-6666-666666666666'
  from c cross join generate_series(1, 3) g
 where (c.n = 1) or (c.n = 2 and g <= 2) or (c.n = 3 and g = 1)
on conflict (mes, clid, prueba) do nothing;

-- Revisar metas del mes (para ver el paso hecho) NO se marca: queda como tarea del KAM.
