/**
 * One-time migration for membership types support.
 *
 *   1. Seeds the `membershipTypes` collection with Family (default), Single,
 *      and Dependant, if they don't already exist (matched by name).
 *   2. Backfills every Member user with no `membershipTypeId` to the default
 *      type (Family).
 *   3. Migrates existing `membershipFees` docs (old schema: a free-text
 *      `membershipType` name) onto the new `membershipTypeId` field:
 *        - a fee whose name matches a seeded type exactly (case-insensitive)
 *          is mapped to that type;
 *        - an unmatched fee is left alone if more than one fee exists (can't
 *          guess which type it belongs to) — printed for manual follow-up;
 *        - an unmatched fee is mapped to the default type (Family) when it's
 *          the ONLY fee doc, since before this migration every member was
 *          effectively billed from that one fee and all existing members are
 *          being defaulted to Family in this same migration.
 *   4. Removes the now-unused `invoiceConfig.membershipType` field.
 *
 * Usage:
 *   node scripts/migrate-membership-types.js           dry run — writes nothing
 *   node scripts/migrate-membership-types.js --apply   perform the migration
 */

const admin = require('firebase-admin');
const path = require('path');

const SERVICE_ACCOUNT_PATH = path.join(__dirname, 'serviceAccountKey.json');
const APPLY = process.argv.includes('--apply');
const BATCH_SIZE = 400;

admin.initializeApp({
  credential: admin.credential.cert(require(SERVICE_ACCOUNT_PATH)),
});

const db = admin.firestore();

const SEED_TYPES = [
  { name: 'Family', description: 'Family membership', isDefault: true },
  { name: 'Single', description: 'Single membership', isDefault: false },
  { name: 'Dependant', description: 'Dependant member', isDefault: false },
];

async function main() {
  // ─── 1. Seed membership types ────────────────────────────────────────────
  const existingTypesSnap = await db.collection('membershipTypes').get();
  const existingByName = new Map(existingTypesSnap.docs.map((d) => [(d.data().name || '').toLowerCase(), d]));

  const toCreate = SEED_TYPES.filter((t) => !existingByName.has(t.name.toLowerCase()));
  console.log(`Membership types: ${existingTypesSnap.size} existing, ${toCreate.length} to create.`);
  toCreate.forEach((t) => console.log(`  + ${t.name}${t.isDefault ? ' (default)' : ''} — ${t.description}`));

  const typeIdsByName = new Map(
    existingTypesSnap.docs.map((d) => [(d.data().name || '').toLowerCase(), d.id])
  );

  if (APPLY) {
    for (const t of toCreate) {
      const ref = db.collection('membershipTypes').doc();
      await ref.set({
        name: t.name,
        description: t.description,
        isDefault: t.isDefault,
        createdAt: admin.firestore.FieldValue.serverTimestamp(),
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      });
      typeIdsByName.set(t.name.toLowerCase(), ref.id);
      console.log(`Created membership type "${t.name}" (${ref.id}).`);
    }
  }

  const defaultTypeId = typeIdsByName.get('family') || null;
  if (!defaultTypeId) {
    console.log('\n!! Could not determine the default (Family) membership type id. Aborting further steps.');
    if (!APPLY) console.log('(This is expected on a dry run before "Family" is created — re-run with --apply.)');
    return;
  }

  // ─── 2. Backfill members with no membershipTypeId ────────────────────────
  const membersSnap = await db.collection('users').where('role', '==', 'Member').get();
  const toBackfill = membersSnap.docs.filter((d) => !d.data().membershipTypeId);
  console.log(`\nMembers: ${membersSnap.size} total, ${toBackfill.length} missing membershipTypeId -> will default to Family.`);

  if (APPLY && toBackfill.length > 0) {
    let written = 0;
    for (let i = 0; i < toBackfill.length; i += BATCH_SIZE) {
      const batch = db.batch();
      for (const d of toBackfill.slice(i, i + BATCH_SIZE)) {
        batch.update(d.ref, { membershipTypeId: defaultTypeId });
      }
      await batch.commit();
      written += Math.min(BATCH_SIZE, toBackfill.length - i);
      console.log(`  Updated ${written}/${toBackfill.length} members...`);
    }
  }

  // ─── 3. Migrate membershipFees onto membershipTypeId ─────────────────────
  const feesSnap = await db.collection('membershipFees').get();
  const legacyFees = feesSnap.docs.filter((d) => !d.data().membershipTypeId);
  console.log(`\nMembership fees: ${feesSnap.size} total, ${legacyFees.length} without membershipTypeId.`);

  const matched = [];
  const unmatched = [];
  for (const d of legacyFees) {
    const name = (d.data().membershipType || '').toLowerCase();
    const typeId = typeIdsByName.get(name);
    if (typeId) matched.push({ doc: d, typeId, name: d.data().membershipType });
    else unmatched.push(d);
  }

  matched.forEach((m) => console.log(`  "${m.name}" -> mapped to membership type ${m.typeId}`));

  let fallbackTarget = null;
  if (unmatched.length === 1 && legacyFees.length === 1) {
    fallbackTarget = unmatched[0];
    console.log(`  "${fallbackTarget.data().membershipType}" is the only fee on record -> mapping to default (Family), since all existing members are being defaulted to Family.`);
  } else if (unmatched.length > 0) {
    console.log(`  !! ${unmatched.length} fee(s) could not be matched to a membership type by name and there is more than one fee on record — left as-is, needs a manual decision:`);
    unmatched.forEach((d) => console.log(`       doc ${d.id}  membershipType="${d.data().membershipType}"  amount=${d.data().amount}`));
  }

  if (APPLY) {
    for (const m of matched) {
      await m.doc.ref.update({ membershipTypeId: m.typeId });
    }
    if (fallbackTarget) {
      await fallbackTarget.ref.update({ membershipTypeId: defaultTypeId });
    }
  }

  // ─── 4. Clean up invoiceConfig.membershipType ────────────────────────────
  const configDoc = await db.collection('invoiceConfig').doc('default').get();
  if (configDoc.exists && configDoc.data().membershipType !== undefined) {
    console.log(`\ninvoiceConfig.membershipType ("${configDoc.data().membershipType}") is no longer used -> will be removed.`);
    if (APPLY) {
      await configDoc.ref.update({ membershipType: admin.firestore.FieldValue.delete() });
    }
  }

  if (!APPLY) {
    console.log('\nDRY RUN — nothing was written. Re-run with --apply to perform the migration.');
  } else {
    console.log('\nDone.');
  }
}

main().then(() => process.exit(0)).catch((err) => {
  console.error(err);
  process.exit(1);
});
