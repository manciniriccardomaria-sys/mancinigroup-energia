"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Download, FolderOpen, X } from "lucide-react";
import { customerDocumentFilename, customerDocumentSlots, readCustomerDocuments, updateCustomerFolders, type CustomerDocuments, type CustomerDocumentSlot } from "@/lib/customer-documents";
import { quoteBoardStageLabels } from "@/lib/pending-quotes";
import { deleteQuoteBill, downloadQuoteFile, readQuoteBill, uploadQuoteBill, validateBillFile } from "@/lib/quote-bill-files";
import { readCteDocument } from "@/lib/cte-catalog-files";
import { cteAssetId, hasQuoteCte } from "@/lib/quote-cte";
import type { PendingEnergyQuote, QuoteBillAttachment, QuoteBoardStage, QuoteCteAttachment, SessionUser } from "@/lib/types";

export type CustomerFolderSupply = { practice: PendingEnergyQuote; offerName?: string; cteAttachment?: QuoteCteAttachment };
type Props = {
  supplies: CustomerFolderSupply[];
  user: SessionUser;
  onClose: () => void;
  onDocuments: (records: Record<string, CustomerDocuments>) => void;
  showSigned: boolean;
  pendingStage?: QuoteBoardStage;
  onMove: () => Promise<boolean>;
};

type FolderField = { slot: CustomerDocumentSlot; supply: CustomerFolderSupply; label: string; shared?: boolean };
type FolderFile = { field: FolderField; id: string; originalName: string; read: () => Promise<Blob>; automatic?: boolean };

const fieldKey = ({ slot, supply }: FolderField) => `${supply.practice.id}:${slot}`;

export function CustomerDocumentsDialog({ supplies, user, onClose, onDocuments, showSigned, pendingStage, onMove }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const primary = supplies[0];
  const practice = primary.practice;
  const dual = supplies.length === 2;
  const customerName = `${practice.firstName} ${practice.lastName}`.trim() || "Cliente senza nome";
  const [records, setRecords] = useState<Record<string, CustomerDocuments>>();
  const [selected, setSelected] = useState<Record<string, File | undefined>>({});
  const [formVersion, setFormVersion] = useState(0);
  const [retry, setRetry] = useState(0);
  const [busy, setBusy] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [postalPayment, setPostalPayment] = useState(false);
  const primaryRecord = records?.[practice.id];
  const documentsBySupply = supplies.map(({ practice: item }) => records?.[item.id]);
  const address = primaryRecord?.supplyAddress ?? "";
  const email = documentsBySupply.find((item) => item?.email)?.email ?? "";
  const phone = documentsBySupply.find((item) => item?.phone)?.phone ?? supplies.find(({ practice: item }) => item.phone)?.practice.phone ?? "";
  const iban = documentsBySupply.find((item) => item?.iban)?.iban ?? "";

  function sharedField(slot: CustomerDocumentSlot): FolderField {
    return { slot, supply: primary, label: customerDocumentSlots[slot], shared: true };
  }

  const regularFields = [
    sharedField("identity"),
    ...supplies.flatMap((supply): FolderField[] => {
      const commodity = supply.practice.commodity === "luce" ? "Luce" : "Gas";
      return [
        { slot: "previousBill", supply, label: dual ? `Bolletta ${commodity}` : "Bolletta precedente" },
        { slot: "cte", supply, label: dual ? `CTE ${commodity}` : "CTE" }
      ];
    }),
    sharedField("contract")
  ];
  if (practice.customerType === "BUS" || documentsBySupply.some((item) => item?.files?.companyRegister)) regularFields.push(sharedField("companyRegister"));
  const signedFields: FolderField[] = supplies.filter(({ practice: item }) => showSigned || records?.[item.id]?.files?.signedCte)
    .map((supply) => ({ slot: "signedCte", supply, label: dual ? `CTE ${supply.practice.commodity === "luce" ? "Luce" : "Gas"} firmata` : "CTE firmata" }));
  if (showSigned || documentsBySupply.some((item) => item?.files?.signedPda)) signedFields.push(sharedField("signedPda"));
  const fields = [...regularFields, ...signedFields];
  const signaturesReady = documentsBySupply.every((item) => item?.files?.signedCte) && documentsBySupply.some((item) => item?.files?.signedPda);

  function filesFor(field: FolderField): FolderFile[] {
    const versions = field.shared ? supplies : [field.supply];
    const files = versions.flatMap((supply) => {
      const id = supply.practice.id;
      const file = records?.[id]?.files?.[field.slot];
      if (field.slot === "cte" && file?.id.startsWith("cte_") &&
          file.originalName !== supply.cteAttachment?.file.split("/").at(-1)) return [];
      return file ? [{
        field: { ...field, supply }, id: file.id, originalName: file.originalName,
        read: () => readQuoteBill(file, id)
      }] : [];
    });
    if (field.slot === "previousBill") {
      return [...files, ...(field.supply.practice.attachments ?? []).map((file) => ({
        field, id: file.id, originalName: file.originalName, read: () => readQuoteBill(file)
      }))];
    }
    const attachment = field.supply.cteAttachment;
    if (field.slot !== "cte" || !attachment || !hasQuoteCte(attachment)) return files;
    const originalName = attachment.file.split("/").at(-1) ?? "CTE.pdf";
    if (files.some((file) => file.originalName === originalName)) return files;
    return [{
      field, id: cteAssetId(attachment.provider, attachment.file), originalName, automatic: true,
      read: () => readCteDocument(attachment.provider, attachment.file)
    }, ...files];
  }

  const savedContacts = [
    ["Indirizzo di fornitura", address], ["Email", email], ["Numero telefonico", phone],
    ["IBAN", iban], ["Pagamento", documentsBySupply.some((item) => item?.postalPayment) ? "Bollettino postale" : ""]
  ].filter(([, value]) => value).map(([label, value]) => `${label}: ${value}`).join("\n");
  const hasSavedContent = Boolean(savedContacts || fields.some((field) => filesFor(field).length));

  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
  }, []);

  useEffect(() => {
    let active = true;
    void Promise.all(supplies.map(async ({ practice: item }) => [item.id, await readCustomerDocuments(item.id)] as const))
      .then((values) => {
        if (!active) return;
        setRecords(Object.fromEntries(values));
        setPostalPayment(values.some(([, item]) => Boolean(item.postalPayment)));
      }, () => { if (active) setError("Impossibile caricare i documenti cliente."); });
    return () => { active = false; };
  }, [supplies, retry]);

  function filename(field: FolderField, originalName: string) {
    return customerDocumentFilename(field.slot, field.supply.practice.commodity, field.supply.offerName, customerName, originalName);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!records || busy) return;
    const data = new FormData(event.currentTarget);
    const contacts: CustomerDocuments = {
      email: String(data.get("email") ?? "").trim(),
      phone: String(data.get("phone") ?? "").trim(),
      iban: String(data.get("iban") ?? "").replace(/\s+/g, "").toUpperCase(),
      supplyAddress: String(data.get("supplyAddress") ?? "").trim().replace(/\s+/g, " "),
      postalPayment
    };
    const uploaded: { id: string; file: QuoteBillAttachment }[] = [];
    const changes: Record<string, CustomerDocuments> = Object.fromEntries(supplies.map(({ practice: item }) => [item.id, {
      ...contacts,
      files: {}
    }]));
    setError(""); setNotice(""); setBusy(true);
    try {
      if (contacts.iban && !/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(contacts.iban)) throw new Error("Controlla il formato dell’IBAN.");
      const replacements = fields.flatMap((field) => {
        const file = selected[fieldKey(field)];
        return file ? [{ field, file }] : [];
      });
      replacements.forEach(({ file }) => validateBillFile(file));
      try {
        for (const { field, file } of replacements) {
          const owner = field.supply.practice;
          const renamed = new File([file], filename(field, file.name), { type: file.type });
          const saved = await uploadQuoteBill(renamed, user, owner.createdBy, owner.sourceId, owner.id);
          uploaded.push({ id: owner.id, file: saved });
          changes[owner.id].files![field.slot] = saved;
        }
        const updated = await updateCustomerFolders(Object.entries(changes).map(([id, next]) => ({ id, previous: records[id], changes: next })));
        setRecords(updated);
        onDocuments(updated);
      } catch (problem) {
        await Promise.allSettled(uploaded.map(({ id, file }) => deleteQuoteBill(file, id)));
        throw problem;
      }
      await Promise.allSettled(replacements.flatMap(({ field }) => {
        const id = field.supply.practice.id;
        const old = records[id].files?.[field.slot];
        return old ? [deleteQuoteBill(old, id)] : [];
      }));
      setSelected({});
      setFormVersion((version) => version + 1);
      setNotice("Cartella cliente salvata.");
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

  function renderFile(field: FolderField) {
    return <div className="customer-document-field" key={fieldKey(field)}>
      <label>{field.label}<input type="file" accept=".pdf,.jpg,.jpeg,.png,.webp" onChange={(event) =>
        setSelected({ ...selected, [fieldKey(field)]: event.target.files?.[0] })} /></label>
      {filesFor(field).map(({ field: savedField, id, originalName, read, automatic }) => {
        const name = filename(savedField, originalName);
        return <button key={id} className="secondary-button" type="button" title={name} aria-label={`Scarica ${automatic ? "CTE del preventivo: " : ""}${name}`} onClick={() => {
          setError("");
          void read().then((blob) => downloadQuoteFile(blob, name))
            .catch(() => setError("Impossibile scaricare il documento."));
        }}><Download size={15} aria-hidden="true" /><span>{automatic ? "CTE del preventivo" : name}</span></button>;
      })}
    </div>;
  }

  async function downloadAll() {
    if (!records || !hasSavedContent || downloading || busy) return;
    setError(""); setDownloading(true);
    try {
      const { strToU8, zipSync } = await import("fflate");
      const entries: Record<string, Uint8Array> = {};
      if (savedContacts) entries["Dati cliente.txt"] = strToU8(`${customerName}\n${savedContacts}\n`);
      for (const { field, originalName, read } of fields.flatMap(filesFor)) {
        const basename = filename(field, originalName);
        let name = basename;
        for (let copy = 2; Object.hasOwn(entries, name); copy++) name = basename.replace(/(\.[^.]+)?$/, (extension) => `_${copy}${extension}`);
        entries[name] = new Uint8Array(await (await read()).arrayBuffer());
      }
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
    {!records ? <div className="customer-documents-body">
      {error ? <><p role="alert">{error}</p><button className="secondary-button" type="button" onClick={() => { setError(""); setRetry(retry + 1); }}>Riprova</button></>
        : <p role="status">Caricamento…</p>}
    </div> : <form className="customer-documents-body" key={formVersion} onSubmit={(event) => void save(event)}>
      <fieldset disabled={busy || downloading}>
        <label>Indirizzo di fornitura<input name="supplyAddress" maxLength={240} placeholder="Via, civico, CAP e comune" defaultValue={address} /></label>
        <div className="customer-documents-grid">{regularFields.map(renderFile)}</div>
        {signedFields.length > 0 && <div className="customer-documents-signatures">
          <h3>Documenti firmati</h3>
          {showSigned && !signaturesReady && <p>Carica tutte le CTE firmate e la PDA firmata prima di passare a Firmati da caricare o Caricati.</p>}
          <div className="customer-documents-grid">{signedFields.map(renderFile)}</div>
        </div>}
        <p className="muted-text">PDF, JPG, PNG o WebP · massimo 10 MB per file.</p>
        <div className="customer-documents-grid">
          <label>Email<input name="email" type="email" maxLength={254} defaultValue={email} /></label>
          <label>Numero telefonico<input name="phone" type="tel" maxLength={50} defaultValue={phone} /></label>
          <label>IBAN<input name="iban" type="text" maxLength={42} autoCapitalize="characters" autoComplete="off" spellCheck={false} defaultValue={iban} /></label>
        </div>
        <label className="checkbox-filter customer-documents-postal">
          <input type="checkbox" checked={postalPayment} onChange={(event) => setPostalPayment(event.target.checked)} /> Bollettino postale
        </label>
        <p className="muted-text">Se non inserisci l’IBAN, seleziona Bollettino postale.</p>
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
