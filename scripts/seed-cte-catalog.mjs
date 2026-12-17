import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { cert, deleteApp, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { firebaseServiceAccount, loadProductionEnv } from "./firebase-env.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const pdfDirectory = resolve(root, "data/cte-pdfs-local");
const catalog = JSON.parse(await readFile(join(root, "data/cte-contracts.json"), "utf8"));
const paths = new Set([
  ...catalog.contracts.map(({ provider, file }) => `${provider}/${file}`),
  ...catalog.history.map(({ provider, file }) => `${provider}/${file}`),
  ...catalog.offers.flatMap(({ provider, documents, enrollmentForm }) => [
    ...documents.map(({ file }) => `${provider}/${file}`),
    ...(enrollmentForm ? [`${provider}/${enrollmentForm}`] : [])
  ])
]);
const chunkSize = 512 * 1024;
const records = await Promise.all([...paths].map(async (path) => {
  const bytes = await readFile(join(pdfDirectory, path));
  if (!bytes.subarray(0, 5).equals(Buffer.from("%PDF-")) || bytes.length > 10 * 1024 * 1024) {
    throw new Error(`PDF non valido: ${path}`);
  }
  return {
    id: encodeURIComponent(path), bytes, size: bytes.length, chunkCount: Math.ceil(bytes.length / chunkSize),
    sha256: createHash("sha256").update(bytes).digest("hex")
  };
}));

if (!process.argv.includes("--apply")) {
  console.log(`Anteprima: ${records.length} PDF verificati.`);
} else {
  await loadProductionEnv();
  const app = initializeApp({ credential: cert(firebaseServiceAccount()) });
  try {
    const db = getFirestore(app);
    let inserted = 0;
    for (let start = 0; start < records.length; start += 8) {
      const results = await Promise.all(records.slice(start, start + 8).map(({ id, bytes, ...manifest }) =>
        db.runTransaction(async (transaction) => {
          const ref = db.collection("cteCatalogFiles").doc(id);
          const existing = (await transaction.get(ref)).data();
          if (existing) {
            if (existing.sha256 !== manifest.sha256) throw new Error(`Il file ${id} esiste con un contenuto diverso.`);
            return false;
          }
          transaction.create(ref, manifest);
          for (let index = 0; index < manifest.chunkCount; index++) {
            const chunk = bytes.subarray(index * chunkSize, (index + 1) * chunkSize);
            transaction.create(ref.collection("chunks").doc(String(index)), { data: chunk.toString("base64") });
          }
          return true;
        })
      ));
      inserted += results.filter(Boolean).length;
    }
    console.log(`PDF inseriti: ${inserted}. PDF verificati: ${records.length}.`);
  } finally {
    await deleteApp(app);
  }
}
