-- Programa de lealtad (plan docs/plan-programa-lealtad.md, fases 3, 5, 6 y 9). 3-dic-2026.
-- SOLO LOCAL hasta que Manuel lo apruebe: aplicar en producción requiere su confirmación (RLS).
--
-- Unidad = partner (clid) + ciudad, por mes. `mes` = primer día del mes evaluado (2026-11-01).
-- Quién escribe qué:
--   - KAM/admin: unidades, strikes, UFC, categorías manuales, validación de llamadas, landing list.
--   - Partner: SOLO por lealtad_enviar_llamadas() (sus CLIDs, mes abierto, nunca "validado").
--   - Hub (rol nuevo `hub`, o permiso write:mystery): pruebas de Mystery Shopper y sus capturas.
--   - Cierre del mes: can('write:lealtad_cierre') (admin siempre). Mes cerrado = nadie escribe.
--   - Agentes (Comms, Social Media): service_role desde una Edge Function (sin políticas).
-- La rúbrica vive en src/domain/lealtad.ts; un cambio de rúbrica no reescribe meses cerrados
-- porque lealtad_cierre guarda la foto calculada.

CREATE OR REPLACE FUNCTION public.is_hub()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$ SELECT coalesce((auth.jwt() -> 'app_metadata' ->> 'role') = 'hub', false); $$;
REVOKE ALL ON FUNCTION public.is_hub() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_hub() TO authenticated;

-- Quien puede cargar pruebas de Mystery Shopper.
CREATE OR REPLACE FUNCTION public.puede_mystery()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$ SELECT (SELECT public.is_hub()) OR (SELECT public.can('write:mystery')); $$;
REVOKE ALL ON FUNCTION public.puede_mystery() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.puede_mystery() TO authenticated;

-- ── Tablas ─────────────────────────────────────────────────────────────────────────────────
CREATE TABLE public.lealtad_cierre (
  mes date PRIMARY KEY CHECK (extract(day FROM mes) = 1),
  metas_revisadas_por text, metas_revisadas_at timestamptz,
  cerrado_por text, cerrado_at timestamptz,
  foto jsonb                                  -- categorías por pilar y final, congeladas al cerrar
);

CREATE OR REPLACE FUNCTION public.lealtad_mes_cerrado(p_mes date)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$ SELECT EXISTS (SELECT 1 FROM public.lealtad_cierre WHERE mes = p_mes AND cerrado_at IS NOT NULL); $$;
REVOKE ALL ON FUNCTION public.lealtad_mes_cerrado(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.lealtad_mes_cerrado(date) TO authenticated;

CREATE TABLE public.lealtad_unidades (
  mes date NOT NULL CHECK (extract(day FROM mes) = 1),
  clid text NOT NULL, ciudad text NOT NULL,
  partner text NOT NULL,
  tipo text NOT NULL CHECK (tipo IN ('agregador', 'fleet')),
  kam text,
  ad integer,                                 -- conductores activos del mes (sin TukTuk)
  contacto_ms text,                           -- número o cuenta para el Mystery Shopper
  PRIMARY KEY (mes, clid, ciudad)
);

CREATE TABLE public.lealtad_parks (
  clid text NOT NULL, db_id text NOT NULL, ciudad text NOT NULL,
  cuenta_comms boolean NOT NULL DEFAULT true,
  PRIMARY KEY (clid, db_id)
);

CREATE TABLE public.lealtad_llamadas (
  mes date NOT NULL, clid text NOT NULL, ciudad text NOT NULL,
  llamadas_nuevos integer CHECK (llamadas_nuevos >= 0),
  conv_nuevos integer CHECK (conv_nuevos >= 0 AND conv_nuevos <= llamadas_nuevos),
  llamadas_react integer CHECK (llamadas_react >= 0),
  conv_react integer CHECK (conv_react >= 0 AND conv_react <= llamadas_react),
  drive_url text CHECK (drive_url ~* '^https://(drive|docs)\.google\.com/\S+$'),
  estado text NOT NULL DEFAULT 'borrador' CHECK (estado IN ('borrador', 'enviado', 'corregir', 'validado')),
  nota_kam text,
  enviado_por text, enviado_at timestamptz,
  validado_por text, validado_at timestamptz,
  PRIMARY KEY (mes, clid, ciudad)
);

CREATE TABLE public.lealtad_strikes (
  mes date NOT NULL, clid text NOT NULL, ciudad text NOT NULL,
  strikes integer NOT NULL CHECK (strikes >= 0),
  nota text, registrado_por text DEFAULT (auth.jwt() ->> 'email'),
  PRIMARY KEY (mes, clid, ciudad)
);

CREATE TABLE public.lealtad_mystery (
  mes date NOT NULL, clid text NOT NULL,
  prueba smallint NOT NULL CHECK (prueba BETWEEN 1 AND 3),
  fecha date NOT NULL, canal text NOT NULL, contacto text,
  respuestas jsonb NOT NULL,                  -- 1ª y 2ª pregunta: horas, criterios, motivo de la 2ª
  minutos integer, puntos_tiempo integer, calidad integer, nota numeric(5,1),
  feedback text,
  capturas text[] NOT NULL DEFAULT '{}' CHECK (cardinality(capturas) >= 1),  -- rutas en el bucket
  hub_nombre text NOT NULL,                   -- "Hub 1" / "Hub 2" / "Hub 3"
  hub_user uuid NOT NULL DEFAULT auth.uid(),
  guardada_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (mes, clid, prueba)
);

CREATE TABLE public.lealtad_comunicaciones (
  db_id text NOT NULL, id_envio text NOT NULL,
  fecha date NOT NULL, titulo text, destinatarios integer, vistas integer,
  PRIMARY KEY (db_id, id_envio)
);
CREATE INDEX lealtad_comunicaciones_fecha_idx ON public.lealtad_comunicaciones (fecha);

CREATE TABLE public.lealtad_redes (
  mes date NOT NULL, clid text NOT NULL, red text NOT NULL,
  url text, score numeric(5,1), comentario_ia text,
  PRIMARY KEY (mes, clid, red)
);

CREATE TABLE public.lealtad_ufc (
  mes date NOT NULL, clid text NOT NULL, ciudad text NOT NULL,
  total_ufc integer NOT NULL CHECK (total_ufc >= 0),
  fuente text NOT NULL DEFAULT 'manual',
  PRIMARY KEY (mes, clid, ciudad)
);

-- Categoría puesta a mano por el KAM (manda sobre la calculada).
CREATE TABLE public.lealtad_manual (
  mes date NOT NULL, clid text NOT NULL, ciudad text NOT NULL,
  pilar text NOT NULL CHECK (pilar IN ('performance', 'calls', 'ufc', 'ms', 'comms', 'social')),
  cat text NOT NULL CHECK (cat IN ('oro', 'plata', 'bronce')),
  nota text, puesta_por text DEFAULT (auth.jwt() ->> 'email'),
  PRIMARY KEY (mes, clid, ciudad, pilar)
);

CREATE TABLE public.lealtad_landing (
  mes date NOT NULL, clid text NOT NULL, ciudad text NOT NULL,
  grupo text NOT NULL,
  elegido_por text DEFAULT (auth.jwt() ->> 'email'), elegido_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (mes, clid, ciudad)
);

-- ── RLS ────────────────────────────────────────────────────────────────────────────────────
ALTER TABLE public.lealtad_cierre ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lealtad_unidades ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lealtad_parks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lealtad_llamadas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lealtad_strikes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lealtad_mystery ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lealtad_comunicaciones ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lealtad_redes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lealtad_ufc ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lealtad_manual ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lealtad_landing ENABLE ROW LEVEL SECURITY;

-- Lectura: internos todo; partner solo sus CLIDs (y nunca landing, comunicaciones crudas ni parks);
-- hub solo unidades (para saber a quién probar) y las pruebas.
CREATE POLICY lealtad_cierre_select ON public.lealtad_cierre FOR SELECT TO authenticated
  USING ((SELECT public.is_internal()) OR (SELECT public.is_partner()) OR (SELECT public.puede_mystery()));
CREATE POLICY lealtad_unidades_select ON public.lealtad_unidades FOR SELECT TO authenticated
  USING ((SELECT public.is_internal()) OR (SELECT public.puede_mystery())
      OR ((SELECT public.is_partner()) AND clid = ANY (public.my_clids())));
CREATE POLICY lealtad_parks_select ON public.lealtad_parks FOR SELECT TO authenticated
  USING ((SELECT public.is_internal()));
CREATE POLICY lealtad_llamadas_select ON public.lealtad_llamadas FOR SELECT TO authenticated
  USING ((SELECT public.is_internal()) OR ((SELECT public.is_partner()) AND clid = ANY (public.my_clids())));
CREATE POLICY lealtad_strikes_select ON public.lealtad_strikes FOR SELECT TO authenticated
  USING ((SELECT public.is_internal()) OR ((SELECT public.is_partner()) AND clid = ANY (public.my_clids())));
CREATE POLICY lealtad_mystery_select ON public.lealtad_mystery FOR SELECT TO authenticated
  USING ((SELECT public.is_internal()) OR (SELECT public.puede_mystery())
      OR ((SELECT public.is_partner()) AND clid = ANY (public.my_clids())));
CREATE POLICY lealtad_comunicaciones_select ON public.lealtad_comunicaciones FOR SELECT TO authenticated
  USING ((SELECT public.is_internal()));
CREATE POLICY lealtad_redes_select ON public.lealtad_redes FOR SELECT TO authenticated
  USING ((SELECT public.is_internal()) OR ((SELECT public.is_partner()) AND clid = ANY (public.my_clids())));
CREATE POLICY lealtad_ufc_select ON public.lealtad_ufc FOR SELECT TO authenticated
  USING ((SELECT public.is_internal()) OR ((SELECT public.is_partner()) AND clid = ANY (public.my_clids())));
CREATE POLICY lealtad_manual_select ON public.lealtad_manual FOR SELECT TO authenticated
  USING ((SELECT public.is_internal()) OR ((SELECT public.is_partner()) AND clid = ANY (public.my_clids())));
CREATE POLICY lealtad_landing_select ON public.lealtad_landing FOR SELECT TO authenticated
  USING ((SELECT public.is_internal()));

-- Escritura del KAM/admin, siempre con el mes abierto.
CREATE POLICY lealtad_unidades_write ON public.lealtad_unidades FOR ALL TO authenticated
  USING ((SELECT public.is_kam_or_admin()) AND NOT public.lealtad_mes_cerrado(mes))
  WITH CHECK ((SELECT public.is_kam_or_admin()) AND NOT public.lealtad_mes_cerrado(mes));
CREATE POLICY lealtad_parks_write ON public.lealtad_parks FOR ALL TO authenticated
  USING ((SELECT public.is_kam_or_admin())) WITH CHECK ((SELECT public.is_kam_or_admin()));
CREATE POLICY lealtad_strikes_write ON public.lealtad_strikes FOR ALL TO authenticated
  USING ((SELECT public.is_kam_or_admin()) AND NOT public.lealtad_mes_cerrado(mes))
  WITH CHECK ((SELECT public.is_kam_or_admin()) AND NOT public.lealtad_mes_cerrado(mes));
CREATE POLICY lealtad_ufc_write ON public.lealtad_ufc FOR ALL TO authenticated
  USING ((SELECT public.is_kam_or_admin()) AND NOT public.lealtad_mes_cerrado(mes))
  WITH CHECK ((SELECT public.is_kam_or_admin()) AND NOT public.lealtad_mes_cerrado(mes));
CREATE POLICY lealtad_manual_write ON public.lealtad_manual FOR ALL TO authenticated
  USING ((SELECT public.is_kam_or_admin()) AND NOT public.lealtad_mes_cerrado(mes))
  WITH CHECK ((SELECT public.is_kam_or_admin()) AND NOT public.lealtad_mes_cerrado(mes));
CREATE POLICY lealtad_redes_write ON public.lealtad_redes FOR ALL TO authenticated
  USING ((SELECT public.is_kam_or_admin()) AND NOT public.lealtad_mes_cerrado(mes))
  WITH CHECK ((SELECT public.is_kam_or_admin()) AND NOT public.lealtad_mes_cerrado(mes));
CREATE POLICY lealtad_landing_write ON public.lealtad_landing FOR ALL TO authenticated
  USING ((SELECT public.is_kam_or_admin())) WITH CHECK ((SELECT public.is_kam_or_admin()));
-- El KAM valida o pide corrección (UPDATE). Insertar/borrar llamadas: solo admin (el partner usa la RPC).
CREATE POLICY lealtad_llamadas_kam ON public.lealtad_llamadas FOR UPDATE TO authenticated
  USING ((SELECT public.is_kam_or_admin()) AND NOT public.lealtad_mes_cerrado(mes))
  WITH CHECK ((SELECT public.is_kam_or_admin()) AND NOT public.lealtad_mes_cerrado(mes));
CREATE POLICY lealtad_llamadas_admin_del ON public.lealtad_llamadas FOR DELETE TO authenticated
  USING ((SELECT public.is_admin()));
-- Mystery: el hub crea y corrige SUS pruebas (las de otro hub no), con el mes abierto.
CREATE POLICY lealtad_mystery_ins ON public.lealtad_mystery FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.puede_mystery()) AND hub_user = auth.uid() AND NOT public.lealtad_mes_cerrado(mes));
CREATE POLICY lealtad_mystery_upd ON public.lealtad_mystery FOR UPDATE TO authenticated
  USING (((SELECT public.puede_mystery()) AND hub_user = auth.uid() OR (SELECT public.is_admin())) AND NOT public.lealtad_mes_cerrado(mes))
  WITH CHECK (((SELECT public.puede_mystery()) AND hub_user = auth.uid() OR (SELECT public.is_admin())) AND NOT public.lealtad_mes_cerrado(mes));
CREATE POLICY lealtad_mystery_del ON public.lealtad_mystery FOR DELETE TO authenticated
  USING ((SELECT public.is_admin()));
-- Cierre: revisar metas (KAM) y cerrar (permiso). Una vez cerrado, solo admin lo reabre.
CREATE POLICY lealtad_cierre_write ON public.lealtad_cierre FOR ALL TO authenticated
  USING ((SELECT public.can('write:lealtad_cierre')) OR ((SELECT public.is_kam_or_admin()) AND cerrado_at IS NULL))
  WITH CHECK ((SELECT public.can('write:lealtad_cierre')) OR ((SELECT public.is_kam_or_admin()) AND cerrado_at IS NULL));

-- ── Partner: enviar su reporte de llamadas ─────────────────────────────────────────────────
-- SECURITY DEFINER con chequeos explícitos: el partner no tiene políticas de escritura, así
-- no puede tocar estado/validación/nota del KAM ni CLIDs ajenos.
CREATE OR REPLACE FUNCTION public.lealtad_enviar_llamadas(
  p_mes date, p_clid text, p_ciudad text,
  p_llamadas_nuevos integer, p_conv_nuevos integer, p_llamadas_react integer, p_conv_react integer,
  p_drive_url text, p_enviar boolean DEFAULT true)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_estado text;
BEGIN
  IF NOT ((SELECT public.is_partner()) AND p_clid = ANY (public.my_clids())) THEN
    RAISE EXCEPTION 'Sin permiso para esta cuenta' USING ERRCODE = '42501';
  END IF;
  IF public.lealtad_mes_cerrado(p_mes) THEN
    RAISE EXCEPTION 'El mes ya está cerrado' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.lealtad_unidades WHERE mes = p_mes AND clid = p_clid AND ciudad = p_ciudad) THEN
    RAISE EXCEPTION 'Esta cuenta no participa ese mes' USING ERRCODE = '22023';
  END IF;
  SELECT estado INTO v_estado FROM public.lealtad_llamadas WHERE mes = p_mes AND clid = p_clid AND ciudad = p_ciudad;
  IF v_estado = 'validado' THEN
    RAISE EXCEPTION 'Tu KAM ya validó este reporte' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.lealtad_llamadas AS l (mes, clid, ciudad, llamadas_nuevos, conv_nuevos, llamadas_react, conv_react,
                                           drive_url, estado, enviado_por, enviado_at)
  VALUES (p_mes, p_clid, p_ciudad, p_llamadas_nuevos, p_conv_nuevos, p_llamadas_react, p_conv_react,
          nullif(trim(p_drive_url), ''), CASE WHEN p_enviar THEN 'enviado' ELSE 'borrador' END,
          CASE WHEN p_enviar THEN auth.jwt() ->> 'email' END, CASE WHEN p_enviar THEN now() END)
  ON CONFLICT (mes, clid, ciudad) DO UPDATE SET
    llamadas_nuevos = EXCLUDED.llamadas_nuevos, conv_nuevos = EXCLUDED.conv_nuevos,
    llamadas_react = EXCLUDED.llamadas_react, conv_react = EXCLUDED.conv_react,
    drive_url = EXCLUDED.drive_url,
    estado = EXCLUDED.estado,
    -- Volver a borrador ("Corregir reporte") conserva la nota del KAM a la vista; enviar la limpia.
    nota_kam = CASE WHEN p_enviar THEN NULL ELSE l.nota_kam END,
    enviado_por = EXCLUDED.enviado_por, enviado_at = EXCLUDED.enviado_at;
  RETURN CASE WHEN p_enviar THEN 'enviado' ELSE 'borrador' END;
END;
$$;
REVOKE ALL ON FUNCTION public.lealtad_enviar_llamadas(date, text, text, integer, integer, integer, integer, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.lealtad_enviar_llamadas(date, text, text, integer, integer, integer, integer, text, boolean) TO authenticated;

-- El KAM no puede dejar un reporte "validado" sin que el partner lo haya enviado.
CREATE OR REPLACE FUNCTION public._lealtad_llamadas_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path = public
AS $$
BEGIN
  IF NEW.estado = 'validado' AND OLD.estado IS DISTINCT FROM 'validado' THEN
    IF OLD.estado <> 'enviado' THEN RAISE EXCEPTION 'Solo se valida un reporte enviado' USING ERRCODE = '22023'; END IF;
    NEW.validado_por := auth.jwt() ->> 'email'; NEW.validado_at := now();
  END IF;
  IF NEW.estado = 'corregir' AND coalesce(trim(NEW.nota_kam), '') = '' THEN
    RAISE EXCEPTION 'Escribe qué debe corregir el partner' USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER lealtad_llamadas_guard BEFORE UPDATE ON public.lealtad_llamadas
  FOR EACH ROW EXECUTE FUNCTION public._lealtad_llamadas_guard();

-- ── Auditoría (mismo trigger que el resto) ─────────────────────────────────────────────────
CREATE TRIGGER audit_lealtad_cierre AFTER INSERT OR DELETE OR UPDATE ON public.lealtad_cierre FOR EACH ROW EXECUTE FUNCTION audit_trigger('false', 'mes');
CREATE TRIGGER audit_lealtad_unidades AFTER INSERT OR DELETE OR UPDATE ON public.lealtad_unidades FOR EACH ROW EXECUTE FUNCTION audit_trigger('true', 'mes', 'clid', 'ciudad');
CREATE TRIGGER audit_lealtad_parks AFTER INSERT OR DELETE OR UPDATE ON public.lealtad_parks FOR EACH ROW EXECUTE FUNCTION audit_trigger('true', 'clid', 'db_id');
CREATE TRIGGER audit_lealtad_llamadas AFTER INSERT OR DELETE OR UPDATE ON public.lealtad_llamadas FOR EACH ROW EXECUTE FUNCTION audit_trigger('true', 'mes', 'clid', 'ciudad');
CREATE TRIGGER audit_lealtad_strikes AFTER INSERT OR DELETE OR UPDATE ON public.lealtad_strikes FOR EACH ROW EXECUTE FUNCTION audit_trigger('true', 'mes', 'clid', 'ciudad');
CREATE TRIGGER audit_lealtad_mystery AFTER INSERT OR DELETE OR UPDATE ON public.lealtad_mystery FOR EACH ROW EXECUTE FUNCTION audit_trigger('true', 'mes', 'clid', 'prueba');
CREATE TRIGGER audit_lealtad_redes AFTER INSERT OR DELETE OR UPDATE ON public.lealtad_redes FOR EACH ROW EXECUTE FUNCTION audit_trigger('true', 'mes', 'clid', 'red');
CREATE TRIGGER audit_lealtad_ufc AFTER INSERT OR DELETE OR UPDATE ON public.lealtad_ufc FOR EACH ROW EXECUTE FUNCTION audit_trigger('true', 'mes', 'clid', 'ciudad');
CREATE TRIGGER audit_lealtad_manual AFTER INSERT OR DELETE OR UPDATE ON public.lealtad_manual FOR EACH ROW EXECUTE FUNCTION audit_trigger('true', 'mes', 'clid', 'ciudad', 'pilar');
CREATE TRIGGER audit_lealtad_landing AFTER INSERT OR DELETE OR UPDATE ON public.lealtad_landing FOR EACH ROW EXECUTE FUNCTION audit_trigger('true', 'mes', 'clid', 'ciudad');
-- lealtad_comunicaciones no se audita: la escribe el agente (service_role), una fila por envío.

-- ── Capturas del Mystery Shopper (bucket privado) ──────────────────────────────────────────
-- Ruta: {mes YYYY-MM-DD}/{clid}/{prueba}/{archivo}.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('lealtad-evidencias', 'lealtad-evidencias', false, 5242880, ARRAY['image/png', 'image/jpeg', 'image/webp'])
ON CONFLICT (id) DO NOTHING;

CREATE POLICY lealtad_evid_select ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'lealtad-evidencias' AND (
    (SELECT public.is_internal()) OR (SELECT public.puede_mystery())
    OR ((SELECT public.is_partner()) AND split_part(name, '/', 2) = ANY (public.my_clids()))));
CREATE POLICY lealtad_evid_insert ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'lealtad-evidencias' AND (SELECT public.puede_mystery())
    AND NOT public.lealtad_mes_cerrado(split_part(name, '/', 1)::date));
CREATE POLICY lealtad_evid_delete ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'lealtad-evidencias' AND (owner = auth.uid() OR (SELECT public.is_admin())));

-- ── Privilegios de tabla explícitos (no depender de los default privileges de cada base) ──
-- RLS decide qué filas; esto solo habilita la operación. anon: nada.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['lealtad_cierre','lealtad_unidades','lealtad_parks','lealtad_llamadas','lealtad_strikes',
    'lealtad_mystery','lealtad_comunicaciones','lealtad_redes','lealtad_ufc','lealtad_manual','lealtad_landing'] LOOP
    EXECUTE format('REVOKE ALL ON public.%I FROM anon, PUBLIC', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
  END LOOP;
END $$;

-- ── Preparar el mes: cuentas que participan (partner + ciudad con AD del mes) ──────────────
-- SECURITY INVOKER: corre con los permisos de quien la llama (KAM/admin por RLS). No pisa lo
-- que el KAM ya corrigió a mano (tipo, kam, contacto): solo agrega cuentas nuevas y refresca AD.
-- AD = conductores activos del mes sin TukTuk, Delivery, Cargo ni sub-flotas excluidas.
-- tipo = 'fleet' si todo su AD (sin TukTuk) viene de sub-flotas Fleet; si no, 'agregador'.
CREATE OR REPLACE FUNCTION public.lealtad_preparar_mes(p_mes date)
RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path = public
AS $$
DECLARE n integer;
BEGIN
  IF NOT (SELECT public.is_kam_or_admin()) THEN RAISE EXCEPTION 'Solo KAM o admin' USING ERRCODE = '42501'; END IF;
  WITH base AS (
    SELECT r.clid, r.city AS ciudad,
           sum(r.active_drivers) FILTER (WHERE NOT coalesce(f.is_tuktuk, false))                           AS ad,
           sum(r.active_drivers) FILTER (WHERE NOT coalesce(f.is_tuktuk, false) AND NOT coalesce(f.is_fleet, false)) AS ad_no_fleet,
           max(r.partner) AS partner_fila, max(r.kam) AS kam_fila
    FROM public.rendimiento_mensual r
    LEFT JOIN public.fleetrooms f ON f.db_id = r.db_id
    WHERE r.mes = to_char(p_mes, 'YYYY-MM')
      AND NOT coalesce(f.is_delivery, false) AND NOT coalesce(f.is_cargo, false) AND NOT coalesce(f.exclude_from_taxi, false)
    GROUP BY r.clid, r.city
  )
  INSERT INTO public.lealtad_unidades AS u (mes, clid, ciudad, partner, tipo, kam, ad)
  SELECT p_mes, b.clid, b.ciudad, coalesce(p.partner, fl.nombre_asignado, b.partner_fila, b.clid),
         CASE WHEN coalesce(b.ad_no_fleet, 0) = 0 THEN 'fleet' ELSE 'agregador' END,
         nullif(coalesce(nullif(p.kam, ''), nullif(fl.kam, ''), b.kam_fila), 'SIN KAM'),
         b.ad
  FROM base b
  LEFT JOIN public.partners p ON p.clid = b.clid
  LEFT JOIN public.flotas fl ON fl.clid = b.clid
  WHERE coalesce(b.ad, 0) > 0 AND coalesce(fl.activo, true)
  ON CONFLICT (mes, clid, ciudad) DO UPDATE SET ad = EXCLUDED.ad;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END;
$$;
REVOKE ALL ON FUNCTION public.lealtad_preparar_mes(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.lealtad_preparar_mes(date) TO authenticated;

-- ── Equivalencias de nombres (Social Media no trae CLID) ───────────────────────────────────
-- nombre_norm = normNombre() de src/domain/lealtadIngesta.ts. El KAM las carga cuando la
-- ingesta avisa de un nombre sin cruzar o ambiguo.
CREATE TABLE public.lealtad_alias (
  fuente text NOT NULL CHECK (fuente IN ('social')),
  nombre_norm text NOT NULL, clid text NOT NULL,
  PRIMARY KEY (fuente, nombre_norm)
);
ALTER TABLE public.lealtad_alias ENABLE ROW LEVEL SECURITY;
CREATE POLICY lealtad_alias_select ON public.lealtad_alias FOR SELECT TO authenticated USING ((SELECT public.is_internal()));
CREATE POLICY lealtad_alias_write ON public.lealtad_alias FOR ALL TO authenticated
  USING ((SELECT public.is_kam_or_admin())) WITH CHECK ((SELECT public.is_kam_or_admin()));
REVOKE ALL ON public.lealtad_alias FROM anon, PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.lealtad_alias TO authenticated;
GRANT ALL ON public.lealtad_alias TO service_role;
CREATE TRIGGER audit_lealtad_alias AFTER INSERT OR DELETE OR UPDATE ON public.lealtad_alias FOR EACH ROW EXECUTE FUNCTION audit_trigger('true', 'fuente', 'nombre_norm');

-- Nombres del scoring que no se pudieron cruzar en la última ingesta (para que el KAM los vea).
ALTER TABLE public.lealtad_redes ADD COLUMN IF NOT EXISTS nombre_fuente text;

-- ── Comms del mes (por partner) ─────────────────────────────────────────────────────────────
-- El partner reporta por escrito el total de comunicaciones del mes y el enlace de Drive con la
-- evidencia; el KAM lo revisa en el Drive y lo valida o pide corrección (mismo ciclo que llamadas).
-- El KAM también puede cargarlo a mano (Cargar datos): entra como fuente 'manual' y ya validado.
-- Solo cuenta para la categoría lo validado.
CREATE TABLE public.lealtad_comms_mes (
  mes date NOT NULL, clid text NOT NULL,
  total integer CHECK (total >= 0),
  fuente text NOT NULL DEFAULT 'manual' CHECK (fuente IN ('manual', 'partner')),
  drive_url text CHECK (drive_url ~* '^https://(drive|docs)\.google\.com/\S+$'),
  estado text NOT NULL DEFAULT 'validado' CHECK (estado IN ('borrador', 'enviado', 'corregir', 'validado')),
  nota_kam text,
  enviado_por text, enviado_at timestamptz,
  validado_por text, validado_at timestamptz,
  PRIMARY KEY (mes, clid),
  CHECK (estado = 'borrador' OR total IS NOT NULL)
);
ALTER TABLE public.lealtad_comms_mes ENABLE ROW LEVEL SECURITY;
CREATE POLICY lealtad_comms_mes_select ON public.lealtad_comms_mes FOR SELECT TO authenticated
  USING ((SELECT public.is_internal()) OR ((SELECT public.is_partner()) AND clid = ANY (public.my_clids())));
CREATE POLICY lealtad_comms_mes_write ON public.lealtad_comms_mes FOR ALL TO authenticated
  USING ((SELECT public.is_kam_or_admin()) AND NOT public.lealtad_mes_cerrado(mes))
  WITH CHECK ((SELECT public.is_kam_or_admin()) AND NOT public.lealtad_mes_cerrado(mes));
REVOKE ALL ON public.lealtad_comms_mes FROM anon, PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.lealtad_comms_mes TO authenticated;
GRANT ALL ON public.lealtad_comms_mes TO service_role;
CREATE TRIGGER audit_lealtad_comms_mes AFTER INSERT OR DELETE OR UPDATE ON public.lealtad_comms_mes FOR EACH ROW EXECUTE FUNCTION audit_trigger('true', 'mes', 'clid');

-- Partner: enviar su reporte de Comms (sin escritura directa: no toca estado del KAM ni CLIDs ajenos).
CREATE OR REPLACE FUNCTION public.lealtad_enviar_comms(
  p_mes date, p_clid text, p_total integer, p_drive_url text, p_enviar boolean DEFAULT true)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_estado text;
BEGIN
  IF NOT ((SELECT public.is_partner()) AND p_clid = ANY (public.my_clids())) THEN
    RAISE EXCEPTION 'Sin permiso para esta cuenta' USING ERRCODE = '42501';
  END IF;
  IF public.lealtad_mes_cerrado(p_mes) THEN
    RAISE EXCEPTION 'El mes ya está cerrado' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.lealtad_unidades WHERE mes = p_mes AND clid = p_clid) THEN
    RAISE EXCEPTION 'Esta cuenta no participa ese mes' USING ERRCODE = '22023';
  END IF;
  IF p_enviar AND p_total IS NULL THEN
    RAISE EXCEPTION 'Escribe el total de comunicaciones' USING ERRCODE = '22023';
  END IF;
  SELECT estado INTO v_estado FROM public.lealtad_comms_mes WHERE mes = p_mes AND clid = p_clid;
  IF v_estado = 'validado' THEN
    RAISE EXCEPTION 'Tu KAM ya validó este reporte' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.lealtad_comms_mes AS c (mes, clid, total, fuente, drive_url, estado, enviado_por, enviado_at)
  VALUES (p_mes, p_clid, p_total, 'partner', nullif(trim(p_drive_url), ''), CASE WHEN p_enviar THEN 'enviado' ELSE 'borrador' END,
          CASE WHEN p_enviar THEN auth.jwt() ->> 'email' END, CASE WHEN p_enviar THEN now() END)
  ON CONFLICT (mes, clid) DO UPDATE SET
    total = EXCLUDED.total, fuente = 'partner', drive_url = EXCLUDED.drive_url, estado = EXCLUDED.estado,
    nota_kam = CASE WHEN p_enviar THEN NULL ELSE c.nota_kam END,
    enviado_por = EXCLUDED.enviado_por, enviado_at = EXCLUDED.enviado_at;
  RETURN CASE WHEN p_enviar THEN 'enviado' ELSE 'borrador' END;
END;
$$;
REVOKE ALL ON FUNCTION public.lealtad_enviar_comms(date, text, integer, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.lealtad_enviar_comms(date, text, integer, text, boolean) TO authenticated;

-- Validar exige un reporte enviado del partner (o una carga manual del KAM); corregir exige nota.
CREATE OR REPLACE FUNCTION public._lealtad_comms_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path = public
AS $$
BEGIN
  IF NEW.estado = 'validado' AND (TG_OP = 'INSERT' OR OLD.estado IS DISTINCT FROM 'validado' OR NEW.total IS DISTINCT FROM OLD.total) THEN
    IF NEW.fuente = 'partner' AND TG_OP = 'UPDATE' AND OLD.estado <> 'enviado' THEN
      RAISE EXCEPTION 'Solo se valida un reporte enviado' USING ERRCODE = '22023';
    END IF;
    NEW.validado_por := auth.jwt() ->> 'email'; NEW.validado_at := now();
  END IF;
  IF NEW.estado = 'corregir' AND coalesce(trim(NEW.nota_kam), '') = '' THEN
    RAISE EXCEPTION 'Escribe qué debe corregir el partner' USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER lealtad_comms_guard BEFORE INSERT OR UPDATE ON public.lealtad_comms_mes
  FOR EACH ROW EXECUTE FUNCTION public._lealtad_comms_guard();
