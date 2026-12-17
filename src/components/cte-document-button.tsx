"use client";

import { FileText } from "lucide-react";
import { useState } from "react";
import { readCteDocument } from "@/lib/cte-catalog-files";
import { downloadQuoteFile } from "@/lib/quote-bill-files";
import type { CteProvider } from "@/lib/quote-cte";

export function CteDocumentButton({ provider, file, label, title, className }: {
  provider: CteProvider;
  file: string;
  label: string;
  title?: string;
  className?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  async function download() {
    setBusy(true);
    setError(false);
    try {
      downloadQuoteFile(await readCteDocument(provider, file), file.split("/").at(-1) ?? "CTE.pdf");
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }

  return <>
    <button className={className} type="button" disabled={busy} aria-label={title} onClick={() => void download()}>
      <FileText size={16} aria-hidden="true" />
      {busy ? "Scaricamento…" : label}
    </button>
    {error && <small role="alert">Impossibile scaricare il PDF. Riprova.</small>}
  </>;
}
