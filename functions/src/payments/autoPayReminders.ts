import { onCall, HttpsError } from 'firebase-functions/v2/https';
import * as admin from 'firebase-admin';
import { sendBulkSMS, isTestPhoneNumber } from '../notifications/sms';

const db = admin.firestore();

const TWILIO_SECRETS = ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_PHONE_NUMBER'];

const REMINDER_BODY =
  'SACDO: Save time each month with Auto Pay. Open the SACDO app, go to Profile, and turn on Auto Pay ' +
  'to have your monthly membership invoice paid automatically.';

// Members who are billed but not enrolled in auto-pay: the same population
// invoice generation bills (active Members), whose membership type — or the
// default type when they have none — maps to a fee above zero.
// Mirrors getMembersWithoutAutoPay in sacdo-web/src/services/members.ts.
async function findMembersWithoutAutoPay(): Promise<admin.firestore.QueryDocumentSnapshot[]> {
  const [membersSnap, feesSnap, defaultTypeSnap] = await Promise.all([
    db.collection('users').where('role', '==', 'Member').where('status', '==', 'active').get(),
    db.collection('membershipFees').get(),
    db.collection('membershipTypes').where('isDefault', '==', true).limit(1).get(),
  ]);

  const feeByType = new Map<string, number>();
  feesSnap.docs.forEach((d) => {
    const { membershipTypeId, amount } = d.data();
    if (membershipTypeId) feeByType.set(membershipTypeId, amount ?? 0);
  });
  const defaultTypeId = defaultTypeSnap.empty ? undefined : defaultTypeSnap.docs[0].id;

  return membersSnap.docs.filter((d) => {
    const m = d.data();
    if (m.autoPayEnabled === true) return false;
    const typeId = m.membershipTypeId ?? defaultTypeId;
    return !!typeId && (feeByType.get(typeId) ?? 0) > 0;
  });
}

// Admin-only: texts every billed member who has not enrolled in auto-pay.
// The recipient list is worked out here, not taken from the caller.
export const sendAutoPayReminders = onCall({ secrets: TWILIO_SECRETS }, async (request) => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Authentication required.');

  const callerDoc = await db.collection('users').doc(request.auth.uid).get();
  const caller = callerDoc.data();
  if (!caller || caller.IsAdmin !== true || caller.status !== 'active') {
    throw new HttpsError('permission-denied', 'Admins only.');
  }

  const members = await findMembersWithoutAutoPay();
  const recipients = members
    .map((d) => d.data().phone as string | undefined)
    .filter((phone): phone is string => !!phone && !isTestPhoneNumber(phone))
    .map((phone) => ({ phone, body: REMINDER_BODY }));

  const sent = recipients.length > 0 ? await sendBulkSMS(recipients) : 0;
  const failed = recipients.length - sent;
  const skipped = members.length - recipients.length; // no phone, or a test number

  const adminName = `${caller.firstName} ${caller.lastName}`;
  console.log(`Auto-pay reminders by ${adminName}: sent ${sent}, failed ${failed}, skipped ${skipped}.`);

  await db.collection('auditLog').add({
    adminId: request.auth.uid,
    adminName,
    action: 'autopay_reminders_sent',
    collection: 'users',
    itemDescription: `Auto Pay reminder texts to ${members.length} member(s)`,
    changes: [
      { field: 'sent', oldValue: null, newValue: sent },
      { field: 'failed', oldValue: null, newValue: failed },
      { field: 'skipped', oldValue: null, newValue: skipped },
    ],
    timestamp: admin.firestore.FieldValue.serverTimestamp(),
  }).catch((err) => console.error('Failed to write audit entry for auto-pay reminders:', err.message));

  return { sent, failed, skipped };
});
