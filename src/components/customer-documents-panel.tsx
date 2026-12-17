"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Download, FolderOpen, X } from "lucide-react";
import { customerDocumentSlots, hasSignedDocuments, readCustomerDocuments, signedDocumentSlots, updateCustomerDocuments, type CustomerDocuments, type CustomerDocumentSlot } from "@/lib/customer-documents";
import { quoteBoardStageLabels } from "@/lib/pending-quotes";
import { deleteQuoteBill, downloadQuoteBill, downloadQuoteFile, readQuoteBill, uploadQuoteBill, validateBillFile } from "@/lib/quote-bill-files";
import type { PendingEnergyQuote, QuoteBillAttachment, QuoteBoardStage, SessionUser } from "@/lib/types";

type Props = {
  practice: PendingEnergyQuote;
  user: SessionUser;
  onClose: () => void;
  onDocuments: (documents: CustomerDocuments) => void;
  showSigned: boolean;
  pendingStage?: QuoteBoardStage;
  onMove: () => Promise<boolean>;
};

const fileSlots = Object.keys(customerDocumentSlots) as CustomerDocumentSlot[];

export function CustomerDocumentsDialog({ practice, user, onClose, onDocuments, showSigned, pendingStage, onMove }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const customerName = `${practice.firstName} ${practice.lastName}`.trim() || "Cliente senza nome";
  const [current, setCurrent] = useState<CustomerDocuments>();
  const [selected, setSelected] = useState<Partial<Record<CustomerDocumentSlot, File>>>({});
  const [formVersion, setFormVersion] = useState(0);
  const [retry, setRetry] = useState(0);
  const [busy, setBusy] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const regularSlots = fileSlots.filter((slot) => slot !== "signedCte" && slot !== "signedPda" &&
    (slot !== "companyRegister" || practice.customerType === "BUS" || current?.files?.companyRegister));
  const signedSlots = signedDocumentSlots.filter((slot) => showSigned || current?.files?.[slot]);
  const slots = [...regularSlots, ...signedSlots];
  const previousBills = practice.attachments ?? [];
  const signaturesReady = Boolean(current && hasSignedDocuments(current));
  const savedContacts = current && [
    ["Email", current.email],
    ["Numero telefonico", current.phone ?? practice.phone],
    ["IBAN", current.iban]
  ].filter(([, value]) => value).map(([label, value]) => `${label}: ${value}`).join("\n");
  const hasSavedContent = Boolean(savedContacts || previousBills.length || slots.some((slot) => current?.files?.[slot]));

  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
  }, []);

  useEffect(() => {
    let active = true;
    void readCustomerDocuments(practice.id).then((value) => { if (active) setCurrent(value); }, () => {
      if (active) setError("Impossibile caricare i documenti cliente.");
    });
    return () => { active = false; };
  }, [practice.id, retry]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!current || busy) return;
    const data = new FormData(event.currentTarget);
    const changes: CustomerDocuments = {};
    for (const key of ["email", "phone", "iban"] as const) {
      const raw = String(data.get(key) ?? "").trim();
      const value = key === "iban" ? raw.replace(/\s+/g, "").toUpperCase() : raw;
      if (value !== (current[key] ?? "")) changes[key] = value;
    }
    const uploaded: Partial<Record<CustomerDocumentSlot, QuoteBillAttachment>> = {};
    setError(""); setNotice(""); setBusy(true);
    try {
      const files = slots.flatMap((slot) => selected[slot] ? [[slot, selected[slot]] as const] : []);
      if (!files.length && !Object.keys(changes).length) return;
      if (changes.iban && !/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(changes.iban)) {
        throw new Error("Controlla il formato dell’IBAN.");
      }
      files.forEach(([, file]) => validateBillFile(file));
      try {
        for (const [slot, file] of files) uploaded[slot] = await uploadQuoteBill(file, user, practice.createdBy, practice.sourceId, practice.id);
        const updated = await updateCustomerDocuments(practice.id, current, { ...changes, files: uploaded });
        setCurrent(updated);
        onDocuments(updated);
      } catch (problem) {
        await Promise.allSettled(Object.values(uploaded).map((file) => deleteQuoteBill(file, practice.id)));
        throw problem;
      }
      const replaced = files.flatMap(([slot]) => current.files?.[slot] ? [current.files[slot]] : []);
      await Promise.allSettled(replaced.map((file) => deleteQuoteBill(file, practice.id)));
      setSelected({});
      setFormVersion((version) => version + 1);
      setNotice("Documenti cliente salvati.");
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Impossibile salvare i documenti cliente.");
    } finally { setBusy(false); }
  }

  async function completeMove() {
    setBusy(true);
    try {
      if (await onMove()) dialog.current?.close();
      else setError("Non è stato possibile spostare la pratica. Riprova.");
    } finally { setBusy(false); }
  }

  function renderDownload(file: QuoteBillAttachment, label: string, practiceId?: string) {
    return <button key={file.id} className="secondary-button" type="button" title={file.originalName} aria-label={`Scarica ${label}`} onClick={() => {
      setError("");
      void downloadQuoteBill(file, customerName, practiceId).catch(() => setError("Impossibile scaricare il documento."));
    }}><Download size={15} aria-hidden="true" /><span>{file.originalName}</span></button>;
  }

  function renderFile(slot: CustomerDocumentSlot) {
    const label = customerDocumentSlots[slot];
    const file = current?.files?.[slot];
    return <div className="customer-document-field" key={slot}>
      <label>{label}<input type="file" accept=".pdf,.jpg,.jpeg,.png,.webp" onChange={(event) =>
        setSelected({ ...selected, [slot]: event.target.files?.[0] })} /></label>
      {file && renderDownload(file, label, practice.id)}
      {slot === "previousBill" && previousBills.map((bill) => renderDownload(bill, bill.originalName))}
    </div>;
  }

  async function downloadAll() {
    if (!current || !hasSavedContent || downloading || busy) return;
    setError(""); setDownloading(true);
    try {
      const { strToU8, zipSync } = await import("fflate");
      const entries: Record<string, Uint8Array> = {};
      if (savedContacts) entries["Dati cliente.txt"] = strToU8(`${customerName}\n${savedContacts}\n`);
      async function addFile(slot: CustomerDocumentSlot, file: QuoteBillAttachment, practiceId?: string) {
        const label = customerDocumentSlots[slot];
        const basename = file.originalName.replace(/[/\\]/g, "-");
        let name = `${label} - ${basename}`;
        for (let copy = 2; Object.hasOwn(entries, name); copy++) {
          name = `${label} ${copy} - ${basename}`;
        }
        entries[name] = new Uint8Array(await (await readQuoteBill(file, practiceId)).arrayBuffer());
      }
      for (const slot of slots) {
        const file = current.files?.[slot];
        if (file) await addFile(slot, file, practice.id);
      }
      for (const bill of previousBills) await addFile("previousBill", bill);
      const archive = zipSync(entries, { level: 0 });
      downloadQuoteFile(new Blob([new Uint8Array(archive)], { type: "application/zip" }), `Documenti - ${customerName}.zip`);
    } catch {
      setError("Impossibile scaricare tutti i documenti. Riprova.");
    } finally { setDownloading(false); }
  }

  return <dialog ref={dialog} className="panel saved-quote-dialog customer-documents-dialog print-hidden" aria-labelledby={titleId}
    onClose={onClose} onCancel={(event) => { if (busy) event.preventDefault(); }}>
    <header className="customer-documents-heading">
      <div>
        <p className="eyebrow"><FolderOpen size={15} aria-hidden="true" /> Cartella cliente</p>
        <h2 id={titleId}>{customerName}</h2>
      </div>
      <button className="icon-button" type="button" aria-label="Chiudi cartella cliente" disabled={busy} onClick={() => dialog.current?.close()}><X size={18} aria-hidden="true" /></button>
    </header>
    {!current ? <div className="customer-documents-body">
      {error ? <><p role="alert">{error}</p><button className="secondary-button" type="button" onClick={() => { setError(""); setRetry(retry + 1); }}>Riprova</button></>
        : <p role="status">Caricamento…</p>}
    </div> : <form className="customer-documents-body" key={formVersion} onSubmit={(event) => void save(event)}>
      <fieldset disabled={busy || downloading}>
        <div className="customer-documents-grid">{regularSlots.map(renderFile)}</div>
        {signedSlots.length > 0 && <div className="customer-documents-signatures">
          <h3>Documenti firmati</h3>
          {showSigned && !signaturesReady && <p>Carica CTE e PDA firmate prima di spostare la pratica in Firmati da caricare o Caricati.</p>}
          <div className="customer-documents-grid">{signedSlots.map(renderFile)}</div>
        </div>}
        <p className="muted-text">PDF, JPG, PNG o WebP · massimo 10 MB per file.</p>
        <div className="customer-documents-grid">
          <label>Email<input name="email" type="email" maxLength={254} defaultValue={current.email ?? ""} /></label>
          <label>Numero telefonico<input name="phone" type="tel" maxLength={50} defaultValue={current.phone ?? practice.phone ?? ""} /></label>
          <label>IBAN<input name="iban" type="text" maxLength={42} autoCapitalize="characters" autoComplete="off" spellCheck={false} defaultValue={current.iban ?? ""} /></label>
        </div>
        <div className="customer-documents-actions">
          <button className="secondary-button" type="button" disabled={!hasSavedContent} onClick={() => void downloadAll()}>
            <Download size={15} aria-hidden="true" /> {downloading ? "Preparazione ZIP…" : "Scarica tutto"}
          </button>
          <button className="primary-button" type="submit">{busy ? "Salvataggio…" : "Salva documenti cliente"}</button>
          {pendingStage && <button className="primary-button" type="button" disabled={!signaturesReady} onClick={() => void completeMove()}>
            Sposta in {quoteBoardStageLabels[pendingStage]}
          </button>}
        </div>
      </fieldset>
      {notice && <p role="status">{notice}</p>}
      {error && <p role="alert">{error}</p>}
    </form>}
  </dialog>;
}
