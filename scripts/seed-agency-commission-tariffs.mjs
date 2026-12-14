import { readFile } from "node:fs/promises";
import { isDeepStrictEqual } from "node:util";
import { cert, deleteApp, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { firebaseServiceAccount, loadProductionEnv } from "./firebase-env.mjs";

const catalog = JSON.parse(await readFile(new URL("../data/agency-commission-catalog.json", import.meta.url), "utf8"));
const ids = new Set(catalog.map(tariff => tariff.id));
if (catalog.length !== ids.size || catalog.some(tariff => !tariff.id || !tariff.source)) {
  throw new Error("Il catalogo contiene tariffe duplicate o prive di riferimento.");
}

if (!process.argv.includes("--apply")) {
  console.log(`Anteprima: ${catalog.length} tariffe. Nessuna scrittura effettuata.`);
} else {
  await loadProductionEnv();
  const app = initializeApp({ credential: cert(firebaseServiceAccount()) });
  try {
    const db = getFirestore(app);
    const collection = db.collection("appData/agencyCommissionTariffs/items");
    const inserted = await db.runTransaction(async transaction => {
      const current = new Map((await transaction.get(collection)).docs.map(doc => [doc.id, doc.data()]));
      let total = 0;
      for (const tariff of catalog) {
        const existing = current.get(tariff.id);
        if (existing && !isDeepStrictEqual(existing, tariff)) {
          throw new Error(`La tariffa ${tariff.id} esiste con valori diversi. Usa un nuovo identificativo per la nuova versione.`);
        }
        if (existing) continue;
        transaction.create(collection.doc(tariff.id), tariff);
        total++;
      }
      return total;
    });
    console.log(`Tariffe nuove: ${inserted}. Tariffe verificate: ${catalog.length}.`);
  } finally {
    await deleteApp(app);
  }
}
