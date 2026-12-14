// Preview by default. Use --add-missing to preserve existing Alperia entries and flags.
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const { isDeepStrictEqual } = require('node:util');
const { cert, initializeApp } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');

require.extensions['.ts'] = (module, filename) => {
  module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
  }).outputText, filename);
};

const { defaultQuoteOffers, isAlperiaOffer } = require('../src/lib/offers.ts');
const readOffers = snapshot => new Map(snapshot.docs.map(doc => [doc.id, doc.data()]));
const isAlperiaEntry = ([id, offer]) => id.startsWith('045427') || isAlperiaOffer(offer);

async function main() {
  const { loadProductionEnv, firebaseServiceAccount } = await import('./firebase-env.mjs');
  await loadProductionEnv();
  const account = firebaseServiceAccount();
  initializeApp({ credential: cert(account) });
  const collection = getFirestore().collection('appData/managedOffers/items');
  const before = readOffers(await collection.get());
  const catalog = defaultQuoteOffers().filter(isAlperiaOffer);
  const desired = new Map(catalog.map(offer => [offer.id, offer]));
  if (!catalog.length || catalog.length !== desired.size) throw new Error('Catalogo Alperia vuoto o con codici duplicati.');
  const old = [...before].filter(isAlperiaEntry);
  const addMissing = process.argv.includes('--add-missing');
  const removed = addMissing ? [] : old.filter(([id]) => !desired.has(id));
  const writes = addMissing ? catalog.filter(offer => !before.has(offer.id)).map(offer => ({ ...offer, active: false }))
    : catalog.filter(offer => !isDeepStrictEqual(before.get(offer.id), offer));
  const expected = addMissing ? new Map([...old, ...writes.map(offer => [offer.id, offer])]) : desired;
  const apply = process.argv.includes('--apply');
  console.log(JSON.stringify({
    project: account.projectId,
    mode: apply ? 'apply' : 'dry-run',
    policy: addMissing ? 'add-missing-as-inactive' : 'replace',
    offers: catalog.map(({ code, offerEasy }) => ({ code, offerEasy })),
    writes: writes.length,
    removed: removed.map(([id]) => id),
    otherSuppliers: before.size - old.length
  }, null, 2));
  if (!apply || (!removed.length && !writes.length)) return;

  const backupDirectory = path.resolve('backups');
  fs.mkdirSync(backupDirectory, { recursive: true });
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backup = path.join(backupDirectory, `managed-offers-before-alperia-${timestamp}.json`);
  fs.writeFileSync(backup, JSON.stringify(old.map(([id, data]) => ({ id, data })), null, 2), { mode: 0o600, flag: 'wx' });
  console.log(`Backup: ${backup}`);

  await collection.firestore.runTransaction(async transaction => {
    const latest = readOffers(await transaction.get(collection));
    if (!isDeepStrictEqual(before, latest)) throw new Error('Il catalogo è cambiato dopo l’anteprima. Ripetere il caricamento.');
    for (const [id] of removed) transaction.delete(collection.doc(id));
    for (const offer of writes) transaction.set(collection.doc(offer.id), offer);
  });

  const after = readOffers(await collection.get());
  if (!isDeepStrictEqual(new Map([...after].filter(isAlperiaEntry)), expected)) {
    throw new Error('Il catalogo Alperia riletto non corrisponde al listino.');
  }
  const otherSuppliers = entries => new Map([...entries].filter(entry => !isAlperiaEntry(entry)));
  if (!isDeepStrictEqual(otherSuppliers(before), otherSuppliers(after))) {
    throw new Error('Altre offerte risultano cambiate durante il caricamento.');
  }
  console.log(`Verificate ${expected.size} offerte Alperia e rimosse ${removed.length} tariffe precedenti.`);
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
