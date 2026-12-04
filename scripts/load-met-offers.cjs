// Dry run by default. --replace stages a full MET-only replacement instead of adding missing offers.
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const { isDeepStrictEqual } = require('node:util');
const { cert, initializeApp } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');

require.extensions['.ts'] = (module, filename) => {
  module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
  }).outputText, filename);
};

const { defaultQuoteOffers, isMetOffer } = require('../src/lib/offers.ts');

const entries = snapshot => snapshot.docs.map(doc => ({ id: doc.id, data: doc.data() }));
const metEntry = ({ id, data }) => isMetOffer(data) || id.startsWith('026846');

async function main() {
  const { loadProductionEnv, firebaseServiceAccount } = await import('./firebase-env.mjs');
  await loadProductionEnv();
  const account = firebaseServiceAccount();
  initializeApp({ credential: cert(account) });
  const collection = getFirestore().collection('appData').doc('managedOffers').collection('items');
  const before = entries(await collection.get());
  const replace = process.argv.includes('--replace');
  const apply = process.argv.includes('--apply');
  const catalog = JSON.parse(JSON.stringify(defaultQuoteOffers().filter(isMetOffer)));
  const byId = new Map(catalog.map(offer => [offer.id, offer]));
  if (!catalog.length || byId.size !== catalog.length) throw new Error('Catalogo MET vuoto o con codici duplicati.');

  const current = new Map(before.map(entry => [entry.id, entry]));
  const existingCodes = new Set(before.map(entry => entry.data.code));
  const obsolete = replace ? before.filter(entry => metEntry(entry) && !byId.has(entry.id)) : [];
  const writes = replace
    ? catalog.filter(offer => !isDeepStrictEqual(current.get(offer.id)?.data, offer))
    : catalog.filter(offer => !existingCodes.has(offer.code));

  console.log(JSON.stringify({
    project: account.projectId, mode: apply ? 'apply' : 'dry-run', replace,
    newCatalog: catalog.length,
    writes: writes.length,
    obsolete: obsolete.length,
    preservedOtherSuppliers: before.filter(entry => !metEntry(entry)).length
  }, null, 2));
  if (!apply || (!writes.length && !obsolete.length)) return;

  const backupDirectory = path.join(process.cwd(), 'backups');
  fs.mkdirSync(backupDirectory, { recursive: true });
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backup = path.join(backupDirectory, `managed-offers-before-met-${timestamp}.json`);
  fs.writeFileSync(backup, JSON.stringify(before, null, 2), { mode: 0o600, flag: 'wx' });
  console.log(`Backup: ${backup}`);

  await collection.firestore.runTransaction(async transaction => {
    const latest = entries(await transaction.get(collection));
    if (!isDeepStrictEqual(before, latest)) {
      throw new Error('Il catalogo è cambiato dopo il backup. Ripetere il caricamento.');
    }
    for (const { id } of obsolete) transaction.delete(collection.doc(id));
    for (const offer of writes) {
      const doc = collection.doc(offer.id);
      if (replace) transaction.set(doc, offer);
      else transaction.create(doc, offer);
    }
  });

  const after = entries(await collection.get());
  const verified = new Map(after.map(entry => [entry.id, entry.data]));
  for (const offer of replace ? catalog : writes) {
    if (!isDeepStrictEqual(verified.get(offer.id), offer)) throw new Error(`Verifica fallita: ${offer.code}`);
  }
  if (replace && after.filter(metEntry).length !== catalog.length) {
    throw new Error('Verifica fallita: il numero di offerte MET attive nel catalogo è inatteso.');
  }
  console.log(`Verificate ${replace ? catalog.length : writes.length} offerte MET e rimosse ${obsolete.length} tariffe precedenti.`);
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
