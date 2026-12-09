/**
 * Pure helpers for per-value citations (zone_rule_values).
 * No I/O here – used by the server extraction and by UI (B1b).
 */

export const RULE_PARAMS = [
  "az", "uez", "baumassenziffer", "freiflaechenziffer", "gruenflaechenziffer",
  "vollgeschosse", "dachgeschosse",
  "gesamthoehe", "gesamthoehe_flachdach", "gesamthoehe_schraegdach",
  "fassadenhoehe", "fassadenhoehe_talseitig",
  "gebaeudelaenge", "fassadenlaenge",
  "grenzabstand_klein", "grenzabstand_gross", "strassenabstand",
  "mehrhoehenzuschlag", "laermempfindlichkeit",
] as const;
export type RuleParam = (typeof RULE_PARAMS)[number];

export type RuleStatus = "gelesen" | "unsicher" | "nicht_gelesen" | "nicht_anwendbar";

export interface RuleValue {
  zone_code: string;
  zone_name?: string | null;
  param: RuleParam;
  value_num: number | null;
  value_text: string | null;
  unit: string | null;
  article: string | null;
  paragraph: string | null;
  page: number | null;
  quote: string | null;
  status: RuleStatus;
  confidence?: number | null;
}

export interface PdfPage {
  page: number;
  text: string;
}

/** Lowercase, unify whitespace, apostrophes, dashes, quotes, hyphenation. */
export function normalizeText(s: string): string {
  return s
    .replace(/\u00ad/g, "")
    .replace(/(\p{L})-\s*\n\s*(\p{Ll})/gu, "$1$2")
    .replace(/[\u2018\u2019\u201A\u201B\u2032\u00B4`]/g, "'")
    .replace(/[\u201C\u201D\u201E\u201F\u00AB\u00BB]/g, '"')
    .replace(/[\u2010-\u2015\u2212]/g, "-")
    .replace(/\s+/g, " ")
    .toLowerCase()
    .trim();
}

/** Text normalisation for page text coming out of the PDF (keeps case). */
export function normalizePageText(s: string): string {
  return s
    .replace(/\u00ad/g, "")
    .replace(/(\p{L})-\s*\n\s*(\p{Ll})/gu, "$1$2")
    .replace(/[ \t\f\v]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function escapeRe(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** True if value_num occurs in text in a Swiss notation (0.35 / 0,35 / ,35 / 35 %). */
export function numberInText(value: number, text: string): boolean {
  const t = normalizeText(text);
  const variants = new Set<string>();
  const plain = String(Number(value.toFixed(4)));
  variants.add(plain);
  variants.add(plain.replace(".", ","));
  if (plain.includes(".")) {
    const [int, dec] = plain.split(".");
    if (dec && /^0?$/.test(int ?? "")) {
      variants.add("." + dec);
      variants.add("," + dec);
    }
    // trailing zero e.g. 10.50 / 0.30
    variants.add(plain + "0");
    variants.add(plain.replace(".", ",") + "0");
  } else {
    variants.add(plain + ".0");
    variants.add(plain + ",0");
  }
  for (const v of variants) {
    const re = new RegExp(`(^|[^\\d.,])${escapeRe(v)}(?![\\d]|[.,]\\d)`);
    if (re.test(t)) return true;
  }
  if (value > 0 && value <= 1) {
    const pct = String(Number((value * 100).toFixed(2)));
    const re = new RegExp(`(^|[^\\d.,])(${escapeRe(pct)}|${escapeRe(pct.replace(".", ","))})\\s?(%|prozent)`);
    if (re.test(t)) return true;
  }
  return false;
}

const RATIO_LIMITS: Partial<Record<RuleParam, [number, number]>> = {
  az: [0.05, 5],
  uez: [0.05, 1],
  baumassenziffer: [0.3, 15],
  vollgeschosse: [1, 40],
  dachgeschosse: [1, 40],
  gesamthoehe: [2, 150],
  gesamthoehe_flachdach: [2, 150],
  gesamthoehe_schraegdach: [2, 150],
  fassadenhoehe: [2, 150],
  fassadenhoehe_talseitig: [2, 150],
  grenzabstand_klein: [0, 50],
  grenzabstand_gross: [0, 50],
  strassenabstand: [0, 50],
  gebaeudelaenge: [5, 300],
};

export function isPlausible(param: RuleParam, value: number | null): boolean {
  if (value == null) return true;
  if (!Number.isFinite(value)) return false;
  const lim = RATIO_LIMITS[param];
  if (!lim) return true;
  return value >= lim[0] && value <= lim[1];
}

/** Find the page whose normalized text contains the normalized quote. */
export function findQuotePage(quote: string, pages: PdfPage[], preferred?: number | null): number | null {
  const q = normalizeText(quote);
  if (!q) return null;
  if (preferred != null) {
    const p = pages.find((x) => x.page === preferred);
    if (p && normalizeText(p.text).includes(q)) return preferred;
  }
  for (const p of pages) if (normalizeText(p.text).includes(q)) return p.page;
  return null;
}

/** Validate one model-returned value against the page texts. */
export function validateRuleValue(v: RuleValue, pages: PdfPage[]): RuleValue {
  if (v.status === "nicht_gelesen" || v.status === "nicht_anwendbar") {
    return { ...v, value_num: null, value_text: v.status === "nicht_anwendbar" ? v.value_text : null, confidence: null };
  }
  if (v.value_num == null && !v.value_text) {
    return { ...v, status: "nicht_gelesen", confidence: null };
  }
  const unsure = (): RuleValue => ({ ...v, status: "unsicher", confidence: 0.3 });
  if (!v.quote) return unsure();
  const page = findQuotePage(v.quote, pages, v.page);
  if (page == null) return unsure();
  if (v.value_num != null && !numberInText(v.value_num, v.quote)) return { ...unsure(), page };
  if (!isPlausible(v.param, v.value_num)) return { ...unsure(), page };
  return { ...v, page, status: "gelesen", confidence: 0.9 };
}

/** Split pages into overlapping chunks for very long documents. */
export function chunkPages<T>(pages: T[], max = 120, size = 60, overlap = 5): T[][] {
  if (pages.length <= max) return [pages];
  const out: T[][] = [];
  for (let start = 0; start < pages.length; start += size - overlap) {
    out.push(pages.slice(start, start + size));
    if (start + size >= pages.length) break;
  }
  return out;
}

const STATUS_RANK: Record<RuleStatus, number> = { gelesen: 3, unsicher: 2, nicht_anwendbar: 1, nicht_gelesen: 0 };

/** Merge values from several chunks: best status wins per (zone, param). */
export function mergeRuleValues(lists: RuleValue[][]): RuleValue[] {
  const map = new Map<string, RuleValue>();
  for (const list of lists) {
    for (const v of list) {
      const k = `${v.zone_code}|${v.param}`;
      const cur = map.get(k);
      if (!cur || STATUS_RANK[v.status] > STATUS_RANK[cur.status]) {
        map.set(k, { ...v, zone_name: v.zone_name ?? cur?.zone_name ?? null });
      }
    }
  }
  return [...map.values()];
}

export function getRuleValue<T extends { zone_code: string; param: string }>(
  values: T[] | null | undefined,
  zoneCode: string,
  param: RuleParam,
): T | undefined {
  const z = zoneCode.trim().toLowerCase();
  return (values ?? []).find((v) => v.zone_code.trim().toLowerCase() === z && v.param === param);
}

/** "Art. 13 Abs. 1 BZR, S. 16" */
export function formatCitation(v: {
  article?: string | null;
  paragraph?: string | null;
  page?: number | null;
}, docLabel = "BZR"): string {
  const parts: string[] = [];
  let art = (v.article ?? "").trim();
  if (art) {
    if (/^\d/.test(art)) art = `Art. ${art}`;
    let s = art;
    const para = (v.paragraph ?? "").trim();
    if (para) s += /^abs/i.test(para) ? ` ${para}` : ` Abs. ${para}`;
    if (docLabel) s += ` ${docLabel}`;
    parts.push(s);
  }
  if (v.page != null) parts.push(`S. ${v.page}`);
  return parts.join(", ");
}

export function pdfPageUrl(signedUrl: string, page: number | null | undefined): string {
  return page ? `${signedUrl}#page=${page}` : signedUrl;
}
