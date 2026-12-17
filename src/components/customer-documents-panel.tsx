"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Download, Paperclip } from "lucide-react";
import { customerDocumentSlots, readCustomerDocuments, updateCustomerDocuments, type CustomerDocuments, type CustomerDocumentSlot } from "@/lib/customer-documents";
import { deleteQuoteBill, downloadQuoteBill, uploadQuoteBill, validateBillFile } from "@/lib/quote-bill-files";
import type { PendingEnergyQuote, QuoteBillAttachment, SessionUser } from "@/lib/types";

type Props = {
  practice?: PendingEnergyQuote;
  ensurePractice: () => Promise<PendingEnergyQuote | undefined>;
  onSaved: (practice: PendingEnergyQuote) => void;
  onBusyChange: (busy: boolean) => void;
  customerKey: string;
  customerType: "RES" | "BUS";
  customerName: string;
  quotePhone?: string;
  user: SessionUser;
};

const fileSlots = Object.keys(customerDocumentSlots) as CustomerDocumentSlot[];

export function CustomerDocumentsPanel(props: Props) {
  const [opened, setOpened] = useState(false);
  return <details className="customer-documents-panel print-hidden" onToggle={(event) => {
    if (event.currentTarget.open) setOpened(true);
  }}>
    <summary><Paperclip size={16} aria-hidden="true" /> Documenti cliente</summary>
    {opened && <CustomerDocumentsForm key={props.customerKey} {...props} />}
  </details>;
}

function CustomerDocumentsForm({ practice, ensurePractice, onSaved, onBusyChange, customerType, customerName, quotePhone, user }: Props) {
  const [current, setCurrent] = useState<CustomerDocuments>();
  const [selected, setSelected] = useState<Partial<Record<CustomerDocumentSlot, File>>>({});
  const [formVersion, setFormVersion] = useState(0);
  const [retry, setRetry] = useState(0);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const slots = customerType === "BUS" ? fileSlots : fileSlots.filter((slot) => slot !== "companyRegister");

  useEffect(() => {
    let active = true;
    const load = practice?.id ? readCustomerDocuments(practice.id) : Promise.resolve({});
    void load.then((value) => { if (active) setCurrent(value); }, () => {
      if (active) setError("Impossibile caricare i documenti cliente.");
    });
    return () => { active = false; };
  }, [practice?.id, retry]);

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
    setError(""); setNotice(""); setBusy(true); onBusyChange(true);
    try {
      const files = slots.flatMap((slot) => selected[slot] ? [[slot, selected[slot]] as const] : []);
      if (!files.length && !Object.keys(changes).length) return;
      if (changes.iban && !/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(changes.iban)) {
        throw new Error("Controlla il formato dell’IBAN.");
      }
      files.forEach(([, file]) => validateBillFile(file));
      const target = practice ?? await ensurePractice();
      if (!target) throw new Error("Inserisci nome e cognome per salvare i documenti cliente.");
      try {
        for (const [slot, file] of files) uploaded[slot] = await uploadQuoteBill(file, user, target.createdBy, target.sourceId, target.id);
        setCurrent(await updateCustomerDocuments(target.id, current, { ...changes, files: uploaded }));
      } catch (problem) {
        await Promise.allSettled(Object.values(uploaded).map((file) => deleteQuoteBill(file, target.id)));
        throw problem;
      }
      const replaced = files.flatMap(([slot]) => current.files?.[slot] ? [current.files[slot]] : []);
      await Promise.allSettled(replaced.map((file) => deleteQuoteBill(file, target.id)));
      setSelected({});
      setFormVersion((version) => version + 1);
      setNotice("Documenti cliente salvati.");
      onSaved(target);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Impossibile salvare i documenti cliente.");
    } finally { setBusy(false); onBusyChange(false); }
  }

  if (!current) return <div className="customer-documents-body">
    {error ? <><p role="alert">{error}</p><button className="secondary-button" type="button" onClick={() => { setError(""); setRetry(retry + 1); }}>Riprova</button></>
      : <p role="status">Caricamento…</p>}
  </div>;

  return <form className="customer-documents-body" key={formVersion} onSubmit={(event) => void save(event)}>
    <fieldset disabled={busy}>
      <div className="customer-documents-grid">
        {slots.map((slot) => {
          const label = customerDocumentSlots[slot];
          const file = current.files?.[slot];
          return <div className="customer-document-field" key={slot}>
            <label>{label}<input type="file" accept=".pdf,.jpg,.jpeg,.png,.webp" onChange={(event) =>
              setSelected({ ...selected, [slot]: event.target.files?.[0] })} /></label>
            {file && <button className="secondary-button" type="button" title={file.originalName} aria-label={`Scarica ${label}`} onClick={() => {
              setError("");
              void downloadQuoteBill(file, customerName, practice?.id).catch(() => setError("Impossibile scaricare il documento."));
            }}><Download size={15} aria-hidden="true" /><span>{file.originalName}</span></button>}
          </div>;
        })}
      </div>
      <p className="muted-text">PDF, JPG, PNG o WebP · massimo 10 MB per file.</p>
      <div className="customer-documents-grid">
        <label>Email<input name="email" type="email" maxLength={254} defaultValue={current.email ?? ""} /></label>
        <label>Numero telefonico<input name="phone" type="tel" maxLength={50} defaultValue={current.phone ?? quotePhone ?? ""} /></label>
        <label>IBAN<input name="iban" type="text" maxLength={42} autoCapitalize="characters" autoComplete="off" spellCheck={false} defaultValue={current.iban ?? ""} /></label>
      </div>
      <button className="secondary-button" type="submit">{busy ? "Salvataggio…" : "Salva documenti cliente"}</button>
    </fieldset>
    {notice && <p role="status">{notice}</p>}
    {error && <p role="alert">{error}</p>}
  </form>;
}
