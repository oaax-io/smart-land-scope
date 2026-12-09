import { describe, it, expect } from "vitest";
import {
  validateRuleValue, numberInText, isPlausible, formatCitation, pdfPageUrl, chunkPages,
  type RuleValue, type PdfPage,
} from "./regulation-values";

const pages: PdfPage[] = [
  { page: 15, text: "Art. 12 Wohnzonen\nAllgemeine Bestimmungen." },
  { page: 16, text: "Art. 13 Dichte\n1 In der Zone W3 beträgt die Überbauungs-\nziffer 0,35 und die Fassaden­höhe max. 13.5 m." },
  { page: 17, text: "Die Ausnützungsziffer beträgt 35 % der anrechenbaren Grundstücksfläche." },
];
const base = (o: Partial<RuleValue>): RuleValue => ({
  zone_code: "W3", param: "uez", value_num: 0.35, value_text: null, unit: "", article: "Art. 13",
  paragraph: "1", page: 16, quote: null, status: "gelesen", ...o,
});

describe("Zitat-Validierung", () => {
  it("exakter Treffer → gelesen", () => {
    const r = validateRuleValue(base({ quote: "ziffer 0,35 und die" }), pages);
    expect(r.status).toBe("gelesen");
    expect(r.page).toBe(16);
  });
  it("Zeilenumbruch und Silbentrennung im Zitat", () => {
    const r = validateRuleValue(base({ quote: "beträgt die Überbauungsziffer\n0,35" }), pages);
    expect(r.status).toBe("gelesen");
  });
  it("falsche Seite wird korrigiert", () => {
    const r = validateRuleValue(base({ page: 15, quote: "Überbauungsziffer 0,35" }), pages);
    expect(r.status).toBe("gelesen");
    expect(r.page).toBe(16);
  });
  it("Zahl fehlt im Zitat → unsicher, confidence 0.3", () => {
    const r = validateRuleValue(base({ quote: "In der Zone W3 beträgt die" }), pages);
    expect(r.status).toBe("unsicher");
    expect(r.confidence).toBe(0.3);
    expect(r.value_num).toBe(0.35);
  });
  it("Zitat nirgends gefunden → unsicher", () => {
    expect(validateRuleValue(base({ quote: "erfundener Satz 0.35" }), pages).status).toBe("unsicher");
  });
  it("'0,35' und '35 %' werden als 0.35 erkannt", () => {
    expect(numberInText(0.35, "ziffer 0,35")).toBe(true);
    expect(numberInText(0.35, "ziffer ,35")).toBe(true);
    expect(numberInText(0.35, "beträgt 35 % der")).toBe(true);
    expect(numberInText(0.35, "beträgt 0.36")).toBe(false);
    expect(numberInText(13.5, "max. 13,5 m")).toBe(true);
    expect(numberInText(3, "max. 13 m")).toBe(false);
    const r = validateRuleValue(base({ param: "az", page: 17, quote: "beträgt 35 % der anrechenbaren" }), pages);
    expect(r.status).toBe("gelesen");
  });
});

describe("Plausibilitätsgrenzen", () => {
  it.each([
    ["az", 0.04, false], ["az", 5, true], ["uez", 1.2, false], ["uez", 0.3, true],
    ["baumassenziffer", 16, false], ["fassadenhoehe", 151, false], ["gesamthoehe", 21, true],
    ["vollgeschosse", 41, false], ["grenzabstand_klein", 51, false], ["gebaeudelaenge", 4, false],
    ["gebaeudelaenge", 300, true],
  ] as const)("%s = %s → %s", (p, v, ok) => expect(isPlausible(p, v)).toBe(ok));
  it("unplausibler Wert mit gutem Zitat → unsicher", () => {
    const r = validateRuleValue(base({ param: "fassadenhoehe", value_num: 135, quote: "max. 13.5 m" }), pages);
    expect(r.status).toBe("unsicher");
  });
});

describe("formatCitation", () => {
  it("mit Absatz und Seite", () => expect(formatCitation({ article: "Art. 13", paragraph: "1", page: 16 })).toBe("Art. 13 Abs. 1 BZR, S. 16"));
  it("ohne Absatz", () => expect(formatCitation({ article: "Art. 13", page: 16 })).toBe("Art. 13 BZR, S. 16"));
  it("ohne Seite", () => expect(formatCitation({ article: "13", paragraph: "2" })).toBe("Art. 13 Abs. 2 BZR"));
  it("nur Seite", () => expect(formatCitation({ page: 4 })).toBe("S. 4"));
  it("pdfPageUrl", () => expect(pdfPageUrl("https://x/a.pdf?t=1", 16)).toBe("https://x/a.pdf?t=1#page=16"));
});

describe("chunkPages", () => {
  it("≤120 Seiten: ein Block", () => expect(chunkPages(Array.from({ length: 120 }))).toHaveLength(1));
  it("130 Seiten: 60er-Blöcke mit 5 Überlappung", () => {
    const c = chunkPages(Array.from({ length: 130 }, (_, i) => i + 1));
    expect(c[0]?.at(-1)).toBe(60);
    expect(c[1]?.[0]).toBe(56);
    expect(c.at(-1)?.at(-1)).toBe(130);
  });
});
