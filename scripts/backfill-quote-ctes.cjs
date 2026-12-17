const { createHash } = require("node:crypto");
const { readFileSync } = require("node:fs");
const { basename, join } = require("node:path");
const { cert, deleteApp, initializeApp } = require("firebase-admin/app");
const { getFirestore } = require("firebase-admin/firestore");
const ts = require("typescript");

require.extensions[".ts"] = (module, filename) => {
  const { outputText } = ts.transpileModule(readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true }
  });
  module._compile(outputText, filename);
};
const { findQuoteCte } = require("../src/lib/quote-cte.ts");

const chunkBytes = 512 * 1024;
const apply = process.argv.includes("--apply");
const readJsonArg = (name, fallback) => {
  const argument = process.argv.find((arg) => arg.startsWith(`--${name}=`));
  return argument ? JSON.parse(readFileSync(argument.slice(name.length + 3), "utf8")) : fallback;
};
const zones = readJsonArg("zones", {});
const practiceIds = readJsonArg("practices", null);
const sameAttachment = (a, b) => a?.provider === b?.provider && a?.file === b?.file;

async function main() {
  const { firebaseServiceAccount, loadProductionEnv } = await import("./firebase-env.mjs");
  await loadProductionEnv();
  const app = initializeApp({ credential: cert(firebaseServiceAccount()) });
  try {
    const db = getFirestore(app);
    const practiceCollection = db.collection("appData/pendingEnergyQuotes/items");
    const practices = practiceIds
      ? await db.getAll(...practiceIds.map((id) => practiceCollection.doc(id)))
      : (await practiceCollection.get()).docs;
    const active = practices.filter((item) => item.exists && item.get("completedQuoteId") && (practiceIds || !item.get("trashedAt")));
    const quoteCollection = db.collection("appData/energyQuotes/items");
    const result = {
      selectedPractices: active.length, eligibleQuotes: 0, quoteReferencesUpdated: 0,
      foldersEligible: 0, foldersUpdated: 0, foldersAlreadyWithCte: 0, unresolved: {}, conflicts: 0
    };
    for (const practice of active) {
      const completedId = practice.get("completedQuoteId");
      const quote = await quoteCollection.doc(completedId).get();
      if (!quote.exists) {
        result.conflicts++;
        continue;
      }
      const saved = quote.data();
      const attachment = saved.cteAttachment ?? findQuoteCte(saved, undefined, zones[quote.id] ?? saved.inputSnapshot?.cteZone);
      if (!attachment) {
        result.unresolved[saved.selectedOfferCode] = (result.unresolved[saved.selectedOfferCode] ?? 0) + 1;
        continue;
      }
      const bytes = readFileSync(join(__dirname, "..", "data", "cte-pdfs-local", attachment.provider, attachment.file));
      if (!bytes.subarray(0, 5).equals(Buffer.from("%PDF-"))) throw new Error("File CTE non valido.");
      const folderRef = db.collection("customerDocuments").doc(practice.id);
      const folder = await folderRef.get();
      result.eligibleQuotes++;
      if (folder.get("files.cte")) result.foldersAlreadyWithCte++;
      else result.foldersEligible++;
      if (!apply) continue;

      const outcome = await db.runTransaction(async (transaction) => {
        const [current, currentPractice, currentFolder] = await Promise.all([
          transaction.get(quote.ref),
          transaction.get(practice.ref),
          transaction.get(folderRef)
        ]);
        if (!current.exists || current.get("selectedOfferCode") !== saved.selectedOfferCode ||
            current.get("createdAt") !== saved.createdAt || current.get("updatedAt") !== saved.updatedAt ||
            (current.get("cteAttachment") && !sameAttachment(current.get("cteAttachment"), attachment)) ||
            currentPractice.get("completedQuoteId") !== quote.id || currentPractice.get("trashedAt") !== practice.get("trashedAt")) return { conflict: true };
        const updatedQuote = !sameAttachment(current.get("cteAttachment"), attachment);
        if (updatedQuote) transaction.update(quote.ref, { cteAttachment: attachment });

        if (currentFolder.get("files.cte")) return { updatedQuote };
        const id = "cte_" + createHash("sha256").update(bytes).digest("hex").slice(0, 32);
        const fileRef = folderRef.collection("files").doc(id);
        const actor = currentPractice.get("createdBy");
        const metadata = {
          id, originalName: basename(attachment.file), mimeType: "application/pdf", size: bytes.length,
          chunkCount: Math.ceil(bytes.length / chunkBytes), uploadedAt: new Date().toISOString(), uploadedBy: actor
        };
        transaction.set(fileRef, { ...metadata, ownerId: actor, sourceId: currentPractice.get("sourceId") ?? null, ready: true });
        for (let index = 0; index < metadata.chunkCount; index++) {
          const chunk = bytes.subarray(index * chunkBytes, (index + 1) * chunkBytes);
          transaction.set(fileRef.collection("chunks").doc(String(index)), { data: chunk.toString("base64") });
        }
        transaction.set(folderRef, { files: { cte: metadata } }, { merge: true });
        return { updatedQuote, updatedFolder: true };
      });
      if (outcome.conflict) result.conflicts++;
      if (outcome.updatedQuote) result.quoteReferencesUpdated++;
      if (outcome.updatedFolder) result.foldersUpdated++;
    }
    console.log(JSON.stringify({ apply, ...result }, null, 2));
  } finally {
    await deleteApp(app);
  }
}

main().catch((error) => { console.error(error.message); process.exitCode = 1; });
