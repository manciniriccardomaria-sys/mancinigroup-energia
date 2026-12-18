import { PDFDocument } from "@cantoo/pdf-lib";

type DocumentSource = { originalName: string; read: () => Promise<Blob> };

async function prepareImage(blob: Blob, jpeg: boolean) {
  const bitmap = await createImageBitmap(blob);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Conversione immagine non disponibile.");
    context.drawImage(bitmap, 0, 0);
    return await new Promise<ArrayBuffer>((resolve, reject) => {
      canvas.toBlob((image) => {
        if (!image) return reject(new Error("Conversione immagine non riuscita."));
        void image.arrayBuffer().then(resolve, reject);
      }, jpeg ? "image/jpeg" : "image/png", 0.94);
    });
  } finally {
    bitmap.close();
  }
}

export async function mergeCustomerPdf(sources: DocumentSource[]): Promise<Blob> {
  const merged = await PDFDocument.create();
  for (const { originalName, read } of sources) {
    try {
      const blob = await read();
      if (/\.pdf$/i.test(originalName)) {
        // Some PDFs, including chamber of commerce records, are encrypted but open without a password.
        const source = await PDFDocument.load(await blob.arrayBuffer(), { password: "" });
        if (!source.getPageCount()) throw new Error("PDF senza pagine.");
        const pages = await merged.copyPages(source, source.getPageIndices());
        pages.forEach((page) => merged.addPage(page));
      } else {
        const jpeg = /\.jpe?g$/i.test(originalName);
        const bytes = await prepareImage(blob, jpeg);
        const image = await (jpeg ? merged.embedJpg(bytes) : merged.embedPng(bytes));
        const size = image.scaleToFit(595, 842);
        const page = merged.addPage([size.width, size.height]);
        page.drawImage(image, size);
      }
    } catch {
      throw new Error(`Impossibile aggiungere «${originalName}» al PDF. Verifica che il file si apra e riprova.`);
    }
  }
  return new Blob([new Uint8Array(await merged.save())], { type: "application/pdf" });
}
