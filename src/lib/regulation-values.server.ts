/**
 * Per-value extraction with citations (article, page, quote) → zone_rule_values.
 * Runs in addition to the zone-level pipeline in regulation-extract.server.ts.
 */
import { generateText } from "ai";
import { z } from "zod";
import { createLovableAiGatewayProvider } from "./ai-gateway.server";
import { extractPdfPages } from "./pdf-pages.server";
import {
  RULE_PARAMS,
  chunkPages,
  mergeRuleValues,
  validateRuleValue,
  type PdfPage,
  type RuleParam,
  type RuleValue,
} from "./regulation-values";

const ValueSchema = z.object({
  param: z.string(),
  value_num: z.number().nullable().optional(),
  value_text: z.union([z.string(), z.number()]).nullable().optional(),
  unit: z.string().nullable().optional(),
  article: z.union([z.string(), z.number()]).nullable().optional(),
  paragraph: z.union([z.string(), z.number()]).nullable().optional(),
  page: z.number().nullable().optional(),
  quote: z.string().nullable().optional(),
  status: z.string().nullable().optional(),
});
const ResponseSchema = z.object({
  zones: z.array(
    z.object({
      zone_code: z.string(),
      zone_name: z.string().nullable().optional(),
      values: z.array(ValueSchema).default([]),
    }),
  ),
});

const PROMPT = `Du bist Experte für Schweizer Bau- und Zonenrecht. Du erhältst den Text eines Reglements (BZR/BZO), jede Seite eingeleitet mit "=== SEITE n ===".

Gib für JEDE im Dokument definierte Nutzungszone (inkl. Varianten wie WO3, WA11) JEDEN der folgenden Parameter aus:
${RULE_PARAMS.join(", ")}

Bedeutung: az=Ausnützungsziffer, uez=Überbauungsziffer, vollgeschosse/dachgeschosse=max. Anzahl, Höhen/Längen/Abstände in m, mehrhoehenzuschlag in m, laermempfindlichkeit als value_text (z. B. "II").

Regeln:
- Pro Wert: value_num (Zahl), value_text (nur für Text-Werte), unit ("m", "", "Geschosse"), article (z. B. "Art. 13"), paragraph (z. B. "1"), page (Seitennummer aus "=== SEITE n ==="), quote, status.
- quote = WÖRTLICHER Ausschnitt aus genau dieser Seite (max. 25 Wörter), der den Wert enthält. Nichts umformulieren.
- status "gelesen" wenn der Wert im Dokument steht.
- Steht der Parameter nicht im Dokument: status "nicht_gelesen", value_num null.
- Kennt die Zone den Parameter bewusst nicht (z. B. Stadt Luzern regelt Dichte über Fassadenhöhe/Überbauungsziffer, keine AZ): status "nicht_anwendbar", value_num null.
- Keine Werte erfinden, keine Werte aus anderen Zonen übernehmen.
- Ziffern als Dezimalzahl (0.35, nicht 35 %).

Antworte NUR mit JSON (keine Markdown-Fences):
{"zones":[{"zone_code":"WO3","zone_name":"Wohnzone 3","values":[{"param":"az","value_num":0.5,"value_text":null,"unit":"","article":"Art. 12","paragraph":"2","page":7,"quote":"…","status":"gelesen"}]}]}`;

function parseJson(raw: string): z.infer<typeof ResponseSchema> | null {
  let s = (raw ?? "").trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/i, "");
  const a = s.indexOf("{");
  const b = s.lastIndexOf("}");
  if (a < 0 || b <= a) return null;
  s = s.slice(a, b + 1);
  let obj: unknown = null;
  try { obj = JSON.parse(s); } catch {
    try { obj = JSON.parse(s.replace(/,\s*([}\]])/g, "$1")); } catch { return null; }
  }
  const r = ResponseSchema.safeParse(obj);
  return r.success ? r.data : null;
}

const STATUSES = new Set(["gelesen", "unsicher", "nicht_gelesen", "nicht_anwendbar"]);
const str = (x: unknown) => (x == null || x === "" ? null : String(x));

function toRuleValues(resp: z.infer<typeof ResponseSchema>): RuleValue[] {
  const out: RuleValue[] = [];
  for (const z of resp.zones) {
    const code = z.zone_code.trim();
    if (!code) continue;
    const seen = new Set<string>();
    for (const v of z.values) {
      if (!(RULE_PARAMS as readonly string[]).includes(v.param) || seen.has(v.param)) continue;
      seen.add(v.param);
      out.push({
        zone_code: code,
        zone_name: z.zone_name ?? null,
        param: v.param as RuleParam,
        value_num: typeof v.value_num === "number" ? v.value_num : null,
        value_text: str(v.value_text),
        unit: str(v.unit),
        article: str(v.article),
        paragraph: str(v.paragraph),
        page: typeof v.page === "number" ? Math.round(v.page) : null,
        quote: str(v.quote),
        status: (STATUSES.has(v.status ?? "") ? v.status : "gelesen") as RuleValue["status"],
      });
    }
    // every param must exist for every zone
    for (const p of RULE_PARAMS) {
      if (!seen.has(p)) out.push({
        zone_code: code, zone_name: z.zone_name ?? null, param: p, value_num: null, value_text: null,
        unit: null, article: null, paragraph: null, page: null, quote: null, status: "nicht_gelesen",
      });
    }
  }
  return out;
}

export interface ExtractRuleValuesResult {
  zones: number;
  values: number;
  gelesen: number;
  unsicher: number;
  nicht_gelesen: number;
  nicht_anwendbar: number;
  pages: number;
  pages_with_text: number;
  model: string;
  input_tokens: number;
  output_tokens: number;
}

export async function extractRuleValues(documentId: string): Promise<ExtractRuleValuesResult> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data: doc, error } = await supabaseAdmin
    .from("regulation_documents")
    .select("id, file_path, file_name, title, municipality_id")
    .eq("id", documentId)
    .maybeSingle();
  if (error || !doc) throw new Error("Dokument nicht gefunden");

  const { data: blob, error: dlErr } = await supabaseAdmin.storage
    .from("regulation-documents").download(doc.file_path);
  if (dlErr || !blob) throw new Error(`Download fehlgeschlagen: ${dlErr?.message ?? "leer"}`);
  const buf = new Uint8Array(await blob.arrayBuffer());

  const isPdf = (doc.file_name ?? doc.file_path).toLowerCase().endsWith(".pdf") || blob.type === "application/pdf";
  const pages: PdfPage[] = isPdf
    ? await extractPdfPages(buf)
    : [{ page: 1, text: new TextDecoder().decode(buf) }];
  const withText = pages.filter((p) => p.text.replace(/\s/g, "").length > 20);

  let values: RuleValue[] = [];
  let model = "kein_text";
  let inTok = 0;
  let outTok = 0;

  if (withText.length === 0) {
    console.warn(`[rule-values] ${doc.id}: PDF ohne Text (Scan?) – kein KI-Aufruf`);
    // mark previously known zones as nicht_gelesen
    const { data: prev } = await supabaseAdmin.from("zone_rule_values")
      .select("zone_code, zone_name").eq("document_id", doc.id);
    const zones = new Map((prev ?? []).map((r) => [r.zone_code, r.zone_name]));
    for (const [code, name] of zones) for (const p of RULE_PARAMS) values.push({
      zone_code: code, zone_name: name, param: p, value_num: null, value_text: null, unit: null,
      article: null, paragraph: null, page: null, quote: null, status: "nicht_gelesen",
    });
  } else {
    const apiKey = process.env.LOVABLE_API_KEY;
    if (!apiKey) throw new Error("LOVABLE_API_KEY missing");
    const gateway = createLovableAiGatewayProvider(apiKey);
    const chunks = chunkPages(withText);
    const lists: RuleValue[][] = [];
    for (const chunk of chunks) {
      const body = chunk.map((p) => `=== SEITE ${p.page} ===\n${p.text}`).join("\n\n");
      let parsed: z.infer<typeof ResponseSchema> | null = null;
      for (const m of ["google/gemini-3.8-flash"] as const) {
        try {
          const r = await generateText({
            model: gateway(m),
            messages: [
              { role: "system", content: PROMPT },
              { role: "user", content: `Titel: ${doc.title}\n\n${body}` },
            ],
            maxOutputTokens: 60000,
          });
          inTok += r.usage?.inputTokens ?? 0;
          outTok += r.usage?.outputTokens ?? 0;
          parsed = parseJson(r.text);
          if (parsed && parsed.zones.length > 0) { model = m; break; }
          console.warn(`[rule-values] ${m} lieferte keine Zonen`);
        } catch (e) {
          console.warn(`[rule-values] ${m} fehlgeschlagen:`, e);
        }
      }
      if (!parsed) throw new Error("KI-Antwort nicht lesbar");
      lists.push(toRuleValues(parsed));
    }
    values = mergeRuleValues(lists).map((v) => validateRuleValue(v, pages));
  }

  const now = new Date().toISOString();
  const rows = values.map((v) => ({
    municipality_id: doc.municipality_id,
    document_id: doc.id,
    zone_code: v.zone_code,
    zone_name: v.zone_name ?? null,
    param: v.param,
    value_num: v.value_num,
    value_text: v.value_text,
    unit: v.unit,
    article: v.article,
    paragraph: v.paragraph,
    page: v.page,
    quote: v.quote,
    status: v.status,
    confidence: v.confidence ?? null,
    extracted_at: now,
    model,
  }));
  for (let i = 0; i < rows.length; i += 500) {
    const { error: upErr } = await supabaseAdmin.from("zone_rule_values")
      .upsert(rows.slice(i, i + 500), { onConflict: "document_id,zone_code,param" });
    if (upErr) throw upErr;
  }
  // delete stale values of this document
  const keep = new Set(rows.map((r) => `${r.zone_code}|${r.param}`));
  const { data: existing } = await supabaseAdmin.from("zone_rule_values")
    .select("id, zone_code, param").eq("document_id", doc.id);
  const stale = (existing ?? []).filter((r) => !keep.has(`${r.zone_code}|${r.param}`)).map((r) => r.id);
  for (let i = 0; i < stale.length; i += 200) {
    await supabaseAdmin.from("zone_rule_values").delete().in("id", stale.slice(i, i + 200));
  }

  const count = (s: RuleValue["status"]) => values.filter((v) => v.status === s).length;
  return {
    zones: new Set(values.map((v) => v.zone_code)).size,
    values: values.length,
    gelesen: count("gelesen"),
    unsicher: count("unsicher"),
    nicht_gelesen: count("nicht_gelesen"),
    nicht_anwendbar: count("nicht_anwendbar"),
    pages: pages.length,
    pages_with_text: withText.length,
    model,
    input_tokens: inTok,
    output_tokens: outTok,
  };
}
