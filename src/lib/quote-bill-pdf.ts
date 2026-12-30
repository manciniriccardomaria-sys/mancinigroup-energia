import type { TextItem } from "pdfjs-dist/types/src/display/api";

// Le celle di una tabella possono arrivare in ordine di colonna o come singoli caratteri.
export function billPageLines(items: TextItem[]) {
  const sorted = items.filter(item => item.str.trim() && Math.abs(item.transform[1]) < 0.1)
    .sort((a, b) => b.transform[5] - a.transform[5]);
  const rows: TextItem[][] = [];
  for (const item of sorted) {
    const row = rows.at(-1);
    if (row && row[0].transform[5] - item.transform[5] <= Math.min(3, item.height * 0.35)) row.push(item);
    else rows.push([item]);
  }
  return rows.map(row => {
    row.sort((a, b) => a.transform[4] - b.transform[4]);
    return row.map((item, index) => {
      const prev = row[index - 1];
      const separate = prev && item.transform[4] - prev.transform[4] - prev.width > item.height * 0.12;
      return (separate ? " " : "") + item.str;
    }).join("").trim();
  });
}

export async function readBillPdf(file: Blob) {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).href;
  const task = pdfjs.getDocument({
    data: await file.arrayBuffer(),
    cMapUrl: "/pdf-preview/cmaps/",
    standardFontDataUrl: "/pdf-preview/standard_fonts/",
    useSystemFonts: true
  });
  const lines: string[] = [];
  try {
    const pdf = await task.promise;
    if (pdf.numPages > 60) throw new RangeError();
    let characters = 0;
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const content = await page.getTextContent();
      const items = content.items.filter((item): item is TextItem => "str" in item);
      characters += items.reduce((sum, item) => sum + item.str.length, 0);
      if (characters > 500000 || items.length > 30000) throw new RangeError();
      lines.push(...billPageLines(items), "");
      page.cleanup();
    }
  } catch (error) {
    if (error instanceof RangeError) throw new Error("PDF troppo lungo o complesso. Usa una singola bolletta (massimo 60 pagine).");
    if (error instanceof Error && error.name === "PasswordException") throw new Error("PDF protetto. Seleziona una copia senza password.");
    throw new Error("Impossibile leggere il PDF. Prova con la bolletta originale del fornitore.");
  } finally {
    await task.destroy();
  }
  return lines;
}
