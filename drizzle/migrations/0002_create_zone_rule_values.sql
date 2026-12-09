CREATE TABLE public.zone_rule_values (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  municipality_id uuid REFERENCES public.municipalities(id),
  document_id uuid NOT NULL REFERENCES public.regulation_documents(id) ON DELETE CASCADE,
  zone_code text NOT NULL,
  zone_name text,
  param text NOT NULL CHECK (param IN ('az','uez','baumassenziffer','freiflaechenziffer','gruenflaechenziffer','vollgeschosse','dachgeschosse','gesamthoehe','gesamthoehe_flachdach','gesamthoehe_schraegdach','fassadenhoehe','fassadenhoehe_talseitig','gebaeudelaenge','fassadenlaenge','grenzabstand_klein','grenzabstand_gross','strassenabstand','mehrhoehenzuschlag','laermempfindlichkeit')),
  value_num numeric,
  value_text text,
  unit text,
  article text,
  paragraph text,
  page int,
  quote text,
  status text NOT NULL CHECK (status IN ('gelesen','unsicher','nicht_gelesen','nicht_anwendbar')),
  confidence numeric,
  extracted_at timestamptz DEFAULT now(),
  model text,
  verified boolean DEFAULT false,
  verified_by uuid,
  verified_at timestamptz,
  UNIQUE (document_id, zone_code, param)
);
CREATE INDEX zone_rule_values_muni_zone_idx ON public.zone_rule_values (municipality_id, zone_code);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.zone_rule_values TO authenticated;
GRANT ALL ON public.zone_rule_values TO service_role;
ALTER TABLE public.zone_rule_values ENABLE ROW LEVEL SECURITY;
CREATE POLICY "zrv_read_all" ON public.zone_rule_values FOR SELECT TO authenticated USING (true);
CREATE POLICY "zrv_admin_insert" ON public.zone_rule_values FOR INSERT TO authenticated WITH CHECK (public.is_platform_admin(auth.uid()));
CREATE POLICY "zrv_admin_update" ON public.zone_rule_values FOR UPDATE TO authenticated USING (public.is_platform_admin(auth.uid()));
CREATE POLICY "zrv_admin_delete" ON public.zone_rule_values FOR DELETE TO authenticated USING (public.is_platform_admin(auth.uid()));