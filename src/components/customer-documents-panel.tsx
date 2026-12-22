"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Download, Eye, Files, FolderOpen, X } from "lucide-react";
import { CustomerFilePreview, type PreviewFile } from "./customer-file-preview";
import { supplyAddressLines } from "@/lib/normalize";
import { customerDocumentFilename, customerDocumentSlots, propertyTitleLabels, readCustomerDocuments, updateCustomerFolders, type CustomerDocuments, type CustomerDocumentSlot, type PropertyTitle } from "@/lib/customer-documents";
import { quoteBoardStageLabels } from "@/lib/pending-quotes";
import { deleteQuoteBill, downloadQuoteFile, readQuoteBill, uploadQuoteBill, validateBillFile } from "@/lib/quote-bill-files";
import { readCteDocument } from "@/lib/cte-catalog-files";
import { cteAssetId, hasQuoteCte } from "@/lib/quote-cte";
import type { PendingEnergyQuote, QuoteBoardStage, QuoteCteAttachment, SessionUser } from "@/lib/types";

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

type FolderField = { slot: CustomerDocumentSlot; supply: CustomerFolderSupply; label: string; shared?: boolean; combined?: boolean };
type FolderFile = { field: FolderField; id: string; originalName: string; read: () => Promise<Blob>; automatic?: boolean };

type ContactKey = Exclude<keyof CustomerDocuments, "files" | "postalPayment" | "propertyTitle">;

const fieldKey = ({ slot, supply }: FolderField) => `${supply.practice.id}:${slot}`;

export function CustomerDocumentsDialog({ supplies, user, onClose, onDocuments, showSigned, pendingStage, onMove }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const primary = supplies[0];
  const practice = primary.practice;
  const dual = supplies.length === 2;
  const customerName = `${practice.firstName} ${practice.lastName}`.trim() || "Cliente senza nome";
  const [records, setRecords] = useState<Record<string, CustomerDocuments>>();
  const latestRecords = useRef<Record<string, CustomerDocuments>>({});
  const saveQueue = useRef<Promise<boolean>>(Promise.resolve(true));
  const [savingCount, setSavingCount] = useState(0);
  const [savingPropertyTitle, setSavingPropertyTitle] = useState(false);
  const [saveErrors, setSaveErrors] = useState<Record<string, string>>({});
  const [retry, setRetry] = useState(0);
  const [busy, setBusy] = useState(false);
  const [downloading, setDownloading] = useState<"zip" | "pdf">();
  const [preview, setPreview] = useState<PreviewFile>();
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const primaryRecord = records?.[practice.id];
  const documentsBySupply = supplies.map(({ practice: item }) => records?.[item.id]);
  const address = primaryRecord?.supplyAddress ?? "";
  const propertyRecord = documentsBySupply.find((item) => item?.propertyTitle);
  const propertyTitle = propertyRecord?.propertyTitle;
  const propertyTitleDetail = propertyRecord?.propertyTitleDetail ?? "";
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
  const signedField = { ...sharedField("signedPda"), combined: true, label: "PDA+CTE Firmata" };
  const signedFields: FolderField[] = [
    sharedField("signedPda"),
    ...supplies.map((supply): FolderField => ({
      slot: "signedCte", supply, label: dual ? `CTE ${supply.practice.commodity === "luce" ? "Luce" : "Gas"} firmata` : "CTE firmata"
    }))
  ];
  // Both signature slots reference the same upload. Paired folders each own a copy.
  function signedFiles(merge = false) {
    const seen = new Set<string>();
    return signedFields.flatMap((field) => {
      const files = filesFor(field);
      return merge && field.slot === "signedPda" ? files.slice(0, 1) : files;
    }).filter(({ field, id }) => {
      const key = records?.[field.supply.practice.id]?.files?.[field.slot]?.bundleId ?? id;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }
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
    ["Indirizzo di fornitura", address], ["Titolo sull’immobile", propertyTitle && propertyTitleLabels[propertyTitle]],
    ["Specificazione titolo", propertyTitle === "other" ? propertyTitleDetail : ""],
    ["Email", email], ["Numero telefonico", phone],
    ["IBAN", iban], ["Pagamento", documentsBySupply.some((item) => item?.postalPayment) ? "Bollettino postale" : ""]
  ].filter(([, value]) => value).map(([label, value]) => `${label}: ${value}`).join("\n");
  const hasSavedContent = Boolean(savedContacts || regularFields.some((field) => filesFor(field).length) || signedFiles().length);

  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
  }, []);

  useEffect(() => {
    let active = true;
    void Promise.all(supplies.map(async ({ practice: item }) => [item.id, await readCustomerDocuments(item.id)] as const))
      .then((values) => {
        if (!active) return;
        latestRecords.current = Object.fromEntries(values);
        setRecords(latestRecords.current);
      }, () => { if (active) setError("Impossibile caricare i documenti cliente."); });
    return () => { active = false; };
  }, [supplies, retry]);

  function filename(field: FolderField, originalName: string) {
    const combined = field.combined || Boolean(records?.[field.supply.practice.id]?.files?.[field.slot]?.bundleId);
    return customerDocumentFilename(field.slot, field.supply.practice.commodity, field.supply.offerName, customerName, originalName, combined);
  }

  function enqueueSave(key: string, label: string, save: () => Promise<void>) {
    setSavingCount((count) => count + 1);
    setNotice("");
    saveQueue.current = saveQueue.current.then(async () => {
      try {
        await save();
        setSaveErrors((current) => {
          const remaining = { ...current };
          delete remaining[key];
          return remaining;
        });
        setNotice("Modifiche salvate.");
        return true;
      } catch (problem) {
        const message = problem instanceof Error ? problem.message : "Impossibile salvare la modifica.";
        setSaveErrors((current) => ({ ...current, [key]: `${label}: ${message}` }));
        return false;
      } finally {
        setSavingCount((count) => count - 1);
      }
    });
  }

  async function saveChanges(changes: { id: string; changes: CustomerDocuments }[]) {
    const updated = await updateCustomerFolders(changes.map(({ id, changes }) => ({
      id, previous: latestRecords.current[id], changes
    })));
    latestRecords.current = { ...latestRecords.current, ...updated };
    setRecords(latestRecords.current);
    onDocuments(updated);
  }

  function saveContact(key: ContactKey, label: string, input: HTMLInputElement | HTMLTextAreaElement) {
    const value = input.value.trim();
    const original = input.defaultValue;
    if (input.value === original && !saveErrors[key] && (key === "supplyAddress" || !savingCount)) return;
    const normalized = key === "iban" ? value.replace(/\s+/g, "").toUpperCase()
      : key === "supplyAddress" ? supplyAddressLines(value).join(", ").replace(/\s+/g, " ") : value;
    const valid = input.validity.valid && (key !== "iban" || !normalized || /^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(normalized));
    enqueueSave(key, label, async () => {
      if (!valid) throw new Error(`Controlla il formato del campo ${label}.`);
      const changes = supplies.filter(({ practice: item }) => latestRecords.current[item.id][key] !== normalized)
        .map(({ practice: item }) => ({ id: item.id, changes: { [key]: normalized } }));
      if (changes.length) await saveChanges(changes);
      const displayValue = key === "supplyAddress" ? supplyAddressLines(normalized).join("\n") : normalized;
      if (input.value.trim() === value) input.value = displayValue;
      input.defaultValue = displayValue;
    });
  }

  function savePropertyTitle(value: PropertyTitle | "") {
    setSavingPropertyTitle(true);
    enqueueSave("propertyTitle", "Titolo sull’immobile", async () => {
      try {
        await saveChanges(supplies.map(({ practice: item }) => ({
          id: item.id, changes: { propertyTitle: value, propertyTitleDetail: "" }
        })));
        setSaveErrors((current) => {
          const remaining = { ...current };
          delete remaining.propertyTitleDetail;
          return remaining;
        });
      } finally {
        setSavingPropertyTitle(false);
      }
    });
  }

  function savePostalPayment(input: HTMLInputElement) {
    const postalPayment = input.checked;
    enqueueSave("postalPayment", "Bollettino postale", async () => {
      try {
        await saveChanges(supplies.map(({ practice: item }) => ({ id: item.id, changes: { postalPayment } })));
      } catch (problem) {
        if (input.checked === postalPayment) {
          input.checked = supplies.some(({ practice: item }) => latestRecords.current[item.id].postalPayment);
        }
        throw problem;
      }
    });
  }

  function saveFile(field: FolderField, file: File) {
    setError("");
    enqueueSave(fieldKey(field), field.label, async () => {
      validateBillFile(file);
      const renamed = new File([file], filename(field, file.name), { type: file.type });
      const bundleId = field.combined ? crypto.randomUUID() : undefined;
      const targets = bundleId ? supplies : [field.supply];
      const changes: { id: string; changes: CustomerDocuments }[] = [];
      const rollback: (() => Promise<unknown>)[] = [];
      const replaced: (() => Promise<unknown>)[] = [];
      try {
        for (const { practice: owner } of targets) {
          const saved = await uploadQuoteBill(renamed, user, owner.createdBy, owner.sourceId, owner.id);
          rollback.push(() => deleteQuoteBill(saved, owner.id));
          const bundle = { ...saved, bundleId };
          const files = bundleId ? { signedPda: bundle, signedCte: bundle } : { [field.slot]: saved };
          changes.push({ id: owner.id, changes: { files } });
          const previous = latestRecords.current[owner.id].files;
          const seen = new Set<string>();
          for (const slot of Object.keys(files) as CustomerDocumentSlot[]) {
            const old = previous?.[slot];
            if (!old || seen.has(old.id)) continue;
            seen.add(old.id);
            replaced.push(() => deleteQuoteBill(old, owner.id));
          }
        }
        await saveChanges(changes);
      } catch (problem) {
        await Promise.allSettled(rollback.map((remove) => remove()));
        throw problem;
      }
      await Promise.allSettled(replaced.map((remove) => remove()));
    });
  }

  async function closeFolder() {
    if (busy) return;
    const previousQueue = saveQueue.current;
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && dialog.current?.contains(focused)) focused.blur();
    const pending = saveQueue.current;
    const saved = await pending;
    if (pending === saveQueue.current && (saved || (!savingCount && pending === previousQueue))) {
      dialog.current?.close();
    }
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
      <label>{field.label}<input type="file" accept=".pdf,.jpg,.jpeg,.png,.webp" onChange={(event) => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = "";
        if (file) saveFile(field, file);
      }} /></label>
      {(field.combined ? signedFiles() : filesFor(field)).map(({ field: savedField, id, originalName, read, automatic }) => {
        const downloadName = filename(savedField, originalName);
        return <div key={id} className="customer-document-file">
          <span className="customer-document-name" title={originalName}>{automatic ? "CTE del preventivo" : originalName}</span>
          <div className="customer-document-file-actions">
            <button className="icon-button" type="button" title="Anteprima" aria-label={`Anteprima di ${originalName}`} aria-haspopup="dialog"
              onClick={() => setPreview({ name: originalName, downloadName, read })}><Eye size={16} aria-hidden="true" /></button>
            <button className="icon-button" type="button" title="Scarica" aria-label={`Scarica ${originalName}`} onClick={() => {
              setError("");
              void read().then((blob) => downloadQuoteFile(blob, downloadName))
                .catch(() => setError("Impossibile scaricare il documento."));
            }}><Download size={16} aria-hidden="true" /></button>
          </div>
        </div>;
      })}
    </div>;
  }

  async function downloadAll() {
    if (!records || !hasSavedContent || downloading || busy) return;
    setError(""); setDownloading("zip");
    try {
      const { strToU8, zipSync } = await import("fflate");
      const entries: Record<string, Uint8Array> = {};
      if (savedContacts) entries["Dati cliente.txt"] = strToU8(`${customerName}\n${savedContacts}\n`);
      for (const { field, originalName, read } of [...regularFields.flatMap(filesFor), ...signedFiles()]) {
        const basename = filename(field, originalName);
        let name = basename;
        for (let copy = 2; Object.hasOwn(entries, name); copy++) name = basename.replace(/(\.[^.]+)?$/, (extension) => `_${copy}${extension}`);
        entries[name] = new Uint8Array(await (await read()).arrayBuffer());
      }
      const archive = zipSync(entries, { level: 0 });
      downloadQuoteFile(new Blob([new Uint8Array(archive)], { type: "application/zip" }), `Documenti - ${customerName}.zip`);
    } catch {
      setError("Impossibile scaricare tutti i documenti. Riprova.");
    } finally { setDownloading(undefined); }
  }

  async function mergePdf() {
    const bills = regularFields.filter(({ slot }) => slot === "previousBill").map((field) => {
      const files = filesFor(field);
      return records?.[field.supply.practice.id]?.files?.previousBill ? files.slice(0, 1) : files;
    });
    const identity = filesFor(sharedField("identity")).slice(0, 1);
    const companyRegister = filesFor(sharedField("companyRegister")).slice(0, 1);
    const groups = [signedFiles(true), ...bills, identity];
    if (!signaturesReady || groups.some((files) => !files.length)) {
      setError("Per unire il PDF carica PDA e CTE firmate in un unico file, le bollette e il documento di identità.");
      return;
    }
    setError(""); setDownloading("pdf");
    try {
      const { mergeCustomerPdf } = await import("@/lib/customer-pdf");
      downloadQuoteFile(await mergeCustomerPdf([...groups.flat(), ...companyRegister]), `Documenti - ${customerName}.pdf`);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Impossibile unire i documenti.");
    } finally { setDownloading(undefined); }
  }

  return <>
  <dialog ref={dialog} className="panel saved-quote-dialog customer-documents-dialog print-hidden" aria-labelledby={titleId}
    onClose={onClose} onCancel={(event) => { event.preventDefault(); void closeFolder(); }}>
    <header className="customer-documents-heading">
      <div>
        <p className="eyebrow"><FolderOpen size={15} aria-hidden="true" /> Cartella cliente</p>
        <h2 id={titleId}>{customerName}</h2>
      </div>
      <button className="icon-button" type="button" aria-label="Chiudi cartella cliente" disabled={busy} onClick={() => void closeFolder()}><X size={18} aria-hidden="true" /></button>
    </header>
    {!records ? <div className="customer-documents-body">
      {error ? <><p role="alert">{error}</p><button className="secondary-button" type="button" onClick={() => { setError(""); setRetry(retry + 1); }}>Riprova</button></>
        : <p role="status">Caricamento…</p>}
    </div> : <form className="customer-documents-body" onSubmit={(event) => {
      event.preventDefault();
      if (document.activeElement instanceof HTMLInputElement || document.activeElement instanceof HTMLTextAreaElement) {
        document.activeElement.blur();
      }
    }}>
      <fieldset disabled={busy || Boolean(downloading)}>
        <label>Indirizzo di fornitura<textarea name="supplyAddress" rows={2} maxLength={240} placeholder={"Via e civico\nCAP Comune Provincia"} defaultValue={supplyAddressLines(address).join("\n")} onBlur={(event) => saveContact("supplyAddress", "Indirizzo di fornitura", event.currentTarget)} /></label>
        <fieldset className="customer-documents-property" disabled={savingPropertyTitle}>
          <legend>Titolo sull’immobile</legend>
          {Object.entries(propertyTitleLabels).map(([key, label]) => {
            const option = key as PropertyTitle;
            return <label className="checkbox-filter customer-documents-property-option" key={option}>
              <input type="checkbox" checked={propertyTitle === option}
                onChange={(event) => savePropertyTitle(event.currentTarget.checked ? option : "")} /> {label}
            </label>;
          })}
          {propertyTitle === "other" && <label>Specifica il titolo
            <input name="propertyTitleDetail" maxLength={240} defaultValue={propertyTitleDetail}
              onBlur={(event) => saveContact("propertyTitleDetail", "Specifica il titolo", event.currentTarget)} />
          </label>}
        </fieldset>
        <div className="customer-documents-grid">{regularFields.map(renderFile)}</div>
        <div className="customer-documents-signatures">
          <h3>Documenti firmati</h3>
          {!signaturesReady && (showSigned || dual) && <p>Carica un unico file con la PDA e {dual ? "le CTE luce e gas firmate" : "la CTE firmata"}.</p>}
          <div className="customer-documents-grid">{renderFile(signedField)}</div>
        </div>
        <p className="muted-text">PDF, JPG, PNG o WebP · massimo 10 MB per file.</p>
        <div className="customer-documents-grid">
          <label>Email<input name="email" type="email" maxLength={254} defaultValue={email} onBlur={(event) => saveContact("email", "Email", event.currentTarget)} /></label>
          <label>Numero telefonico<input name="phone" type="tel" maxLength={50} defaultValue={phone} onBlur={(event) => saveContact("phone", "Numero telefonico", event.currentTarget)} /></label>
          <label>IBAN<input name="iban" type="text" maxLength={42} autoCapitalize="characters" autoComplete="off" spellCheck={false} defaultValue={iban} onBlur={(event) => saveContact("iban", "IBAN", event.currentTarget)} /></label>
        </div>
        <label className="checkbox-filter customer-documents-postal">
          <input type="checkbox" defaultChecked={documentsBySupply.some((item) => item?.postalPayment)} onChange={(event) => savePostalPayment(event.currentTarget)} /> Bollettino postale
        </label>
        <p className="muted-text">Se non inserisci l’IBAN, seleziona Bollettino postale.</p>
        <div className="customer-documents-actions">
          <button className="secondary-button" type="button" disabled={!hasSavedContent || savingCount > 0} onClick={() => void downloadAll()}>
            <Download size={15} aria-hidden="true" /> {downloading === "zip" ? "Preparazione ZIP…" : "Scarica tutto"}
          </button>
          <button className="secondary-button" type="button" disabled={savingCount > 0} onClick={() => void mergePdf()}>
            <Files size={15} aria-hidden="true" /> {downloading === "pdf" ? "Preparazione PDF…" : "Unisci PDF"}
          </button>
          {pendingStage && <button className="primary-button" type="button" disabled={!signaturesReady || savingCount > 0} onClick={() => void completeMove()}>
            Sposta in {quoteBoardStageLabels[pendingStage]}
          </button>}
        </div>
      </fieldset>
      {(savingCount > 0 || notice) && <p role="status">{savingCount > 0 ? "Salvataggio automatico…" : notice}</p>}
      {Object.entries(saveErrors).map(([key, message]) => <p key={key} role="alert">{message}</p>)}
      {error && <p role="alert">{error}</p>}
    </form>}
  </dialog>
  {preview && <CustomerFilePreview file={preview} onClose={() => setPreview(undefined)} />}
  </>;
}
