"use client";

import { useEffect, useId, useRef, useState } from "react";
import Image from "next/image";
import { Download, X } from "lucide-react";
import type { PDFDocumentLoadingTask, PDFDocumentProxy, RenderTask } from "pdfjs-dist";
import { downloadQuoteFile } from "@/lib/quote-bill-files";

export type PreviewFile = { name: string; downloadName: string; read: () => Promise<Blob> };
type Preview = { pdf: PDFDocumentProxy } | { imageUrl: string };

export function CustomerFilePreview({ file, onClose }: { file: PreviewFile; onClose: () => void }) {
  const titleId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const [blob, setBlob] = useState<Blob>();
  const [preview, setPreview] = useState<Preview>();
  const [error, setError] = useState("");

  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
  }, []);

  useEffect(() => {
    let active = true;
    let loadingTask: PDFDocumentLoadingTask | undefined;
    let imageUrl: string | undefined;

    async function load() {
      const loaded = await file.read();
      if (!active) return;
      setBlob(loaded);

      if (/\.(png|jpe?g|webp)$/i.test(file.name)) {
        imageUrl = URL.createObjectURL(loaded);
        setPreview({ imageUrl });
        return;
      }

      const [pdfjs, data] = await Promise.all([import("pdfjs-dist"), loaded.arrayBuffer()]);
      if (!active) return;
      pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).href;
      loadingTask = pdfjs.getDocument({
        data,
        cMapUrl: "/pdf-preview/cmaps/",
        standardFontDataUrl: "/pdf-preview/standard_fonts/",
        wasmUrl: "/pdf-preview/wasm/"
      });
      const pdf = await loadingTask.promise;
      if (active) setPreview({ pdf });
    }

    void load().catch((problem: unknown) => {
      if (!active) return;
      setError(problem instanceof Error && problem.name === "PasswordException"
        ? "Il PDF è protetto da password. Scaricalo per aprirlo."
        : "Impossibile visualizzare l’anteprima del file.");
    });
    return () => {
      active = false;
      if (imageUrl) URL.revokeObjectURL(imageUrl);
      if (loadingTask) void loadingTask.destroy().catch(() => {});
    };
  }, [file]);

  return <dialog ref={dialog} className="panel saved-quote-dialog customer-file-preview print-hidden" aria-labelledby={titleId} onClose={onClose}>
    <header className="customer-file-preview-heading">
      <h2 id={titleId}>{file.name}</h2>
      <button className="icon-button" type="button" title="Scarica" aria-label={`Scarica ${file.name}`} disabled={!blob} onClick={() => {
        if (blob) downloadQuoteFile(blob, file.downloadName);
      }}><Download size={16} aria-hidden="true" /></button>
      <button className="icon-button" type="button" aria-label="Chiudi anteprima" autoFocus
        onClick={() => dialog.current?.close()}><X size={20} aria-hidden="true" /></button>
    </header>
    <div className="customer-file-preview-body" role="region" aria-label="Contenuto del documento" tabIndex={0}>
      {error ? <p role="alert">{error}</p> : !preview ? <p role="status">Caricamento anteprima…</p>
        : "imageUrl" in preview ? <Image src={preview.imageUrl} alt={file.name} width={0} height={0} unoptimized
          onError={() => setError("Impossibile visualizzare l’immagine.")} />
        : Array.from({ length: preview.pdf.numPages }, (_, index) =>
          <PdfPreviewPage key={index} pdf={preview.pdf} number={index + 1} />
        )}
    </div>
  </dialog>;
}

function PdfPreviewPage({ pdf, number }: { pdf: PDFDocumentProxy; number: number }) {
  const paper = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [visible, setVisible] = useState(false);
  const [error, setError] = useState(false);

  useEffect(() => {
    if (!paper.current) return;
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), {
      root: paper.current.parentElement, rootMargin: "400px 0px"
    });
    observer.observe(paper.current);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const target = canvas.current;
    const pageContainer = paper.current;
    if (!visible || !target || !pageContainer) return;
    let active = true;
    let render: RenderTask | undefined;

    void pdf.getPage(number).then(async (page) => {
      if (!active) return;
      const { width, height } = page.getViewport({ scale: 1 });
      pageContainer.style.aspectRatio = `${width} / ${height}`;
      const viewport = page.getViewport({
        scale: Math.min(pageContainer.clientWidth * Math.min(window.devicePixelRatio || 1, 2) / width, 2048 / Math.max(width, height))
      });
      target.width = Math.ceil(viewport.width);
      target.height = Math.ceil(viewport.height);
      render = page.render({ canvas: target, viewport });
      await render.promise;
    }).catch(() => { if (active) setError(true); });

    return () => {
      active = false;
      render?.cancel();
      target.width = 0;
      target.height = 0;
    };
  }, [number, pdf, visible]);

  return <div className="customer-file-preview-page" ref={paper}>
    {error ? <p role="alert">Impossibile visualizzare la pagina {number}.</p>
      : visible && <canvas ref={canvas} role="img" aria-label={`Pagina ${number}`} />}
  </div>;
}
