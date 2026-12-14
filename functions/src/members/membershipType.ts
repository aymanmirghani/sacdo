import { onCall, HttpsError } from 'firebase-functions/v2/https';
import * as admin from 'firebase-admin';

const db = admin.firestore();

// Changes a member's membership type and reprices their outstanding invoices to
// match the new type's fee mapping. Routed through a Cloud Function because it
// touches both users/ and invoices/ and needs the fee lookup done server-side
// with admin privileges, mirroring applyAutoPayEnrollment in payments/stripe.ts.
export const setMemberMembershipType = onCall(async (request) => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Authentication required.');

  const callerDoc = await db.collection('users').doc(request.auth.uid).get();
  if (!callerDoc.exists || !callerDoc.data()?.IsAdmin) {
    throw new HttpsError('permission-denied', 'Admins only.');
  }

  const { memberId, membershipTypeId } = request.data as { memberId?: string; membershipTypeId?: string };
  if (!memberId || !membershipTypeId) {
    throw new HttpsError('invalid-argument', 'memberId and membershipTypeId are required.');
  }

  const [memberDoc, typeDoc] = await Promise.all([
    db.collection('users').doc(memberId).get(),
    db.collection('membershipTypes').doc(membershipTypeId).get(),
  ]);
  if (!memberDoc.exists) throw new HttpsError('not-found', 'Member not found.');
  if (!typeDoc.exists) throw new HttpsError('not-found', 'Membership type not found.');

  await memberDoc.ref.update({ membershipTypeId });

  const feeSnap = await db
    .collection('membershipFees')
    .where('membershipTypeId', '==', membershipTypeId)
    .limit(1)
    .get();

  // No fee mapped for the new type — the member's record is updated, but there
  // is no amount to reprice outstanding invoices to, so they're left alone.
  if (feeSnap.empty) {
    return { updatedInvoices: 0, feeAmount: null };
  }

  const feeAmount: number = feeSnap.docs[0].data().amount ?? 0;

  const unpaidSnap = await db
    .collection('invoices')
    .where('memberId', '==', memberId)
    .where('status', 'in', ['pending', 'overdue'])
    .get();

  if (unpaidSnap.empty) {
    return { updatedInvoices: 0, feeAmount };
  }

  const batch = db.batch();
  unpaidSnap.docs.forEach((d) => {
    batch.update(d.ref, { baseAmount: feeAmount, amount: feeAmount });
  });
  await batch.commit();

  return { updatedInvoices: unpaidSnap.size, feeAmount };
});
