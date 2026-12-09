import { extractText, getDocumentProxy } from "unpdf";
import { normalizePageText } from "./regulation-values";

/** Read a PDF page by page (unpdf = serverless pdf.js build, no canvas). */
export async function extractPdfPages(buf: Uint8Array): Promise<{ page: number; text: string }[]> {
  const pdf = await getDocumentProxy(new Uint8Array(buf));
  const { text } = await extractText(pdf, { mergePages: false });
  return (text as string[]).map((t, i) => ({ page: i + 1, text: normalizePageText(t ?? "") }));
}
