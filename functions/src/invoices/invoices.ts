import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { onDocumentUpdated } from 'firebase-functions/v2/firestore';
import * as admin from 'firebase-admin';
import { processAutoPayInvoices } from '../payments/stripe';
import { sendSMS, sendBulkSMS, isTestPhoneNumber } from '../notifications/sms';

const db = admin.firestore();

const TWILIO_SECRETS = ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_PHONE_NUMBER'];

const money = (n: number) => `$${Number(n ?? 0).toFixed(2)}`;

const dateLabel = (d: Date) =>
  d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

// Admins may generate invoices for the current month, the 6 months before it,
// and the 6 months after it.
const PERIOD_MONTHS_BACK = 6;
const PERIOD_MONTHS_FORWARD = 6;

interface InvoiceConfig {
  generationDay: number;
  dueDay: number;
}

// Builds a map of membershipTypeId -> fee amount, and the id of the default
// membership type (used to price members with no membershipTypeId of their own).
async function loadFeesByMembershipType(): Promise<{ feesByType: Map<string, number>; defaultTypeId: string | null }> {
  const [feesSnap, typesSnap] = await Promise.all([
    db.collection('membershipFees').get(),
    db.collection('membershipTypes').where('isDefault', '==', true).limit(1).get(),
  ]);

  const feesByType = new Map<string, number>();
  feesSnap.docs.forEach((d) => {
    const data = d.data();
    if (data.membershipTypeId) feesByType.set(data.membershipTypeId, data.amount ?? 0);
  });

  return { feesByType, defaultTypeId: typesSnap.empty ? null : typesSnap.docs[0].id };
}

async function buildAndCreateInvoices(
  members: admin.firestore.DocumentSnapshot[],
  config: InvoiceConfig,
  now: Date,
  generatedBy: string
): Promise<number> {
  const period = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;

  const { feesByType, defaultTypeId } = await loadFeesByMembershipType();

  // Build due date: dueDay of current month
  const dueDate = new Date(now.getFullYear(), now.getMonth(), config.dueDay);

  let created = 0;
  const batch = db.batch();
  const fcmTokens: { token: string; memberName: string }[] = [];
  const smsRecipients: { phone: string; body: string }[] = [];

  for (const memberDoc of members) {
    const member = memberDoc.data();
    if (!member) continue;
    const memberId = memberDoc.id;
    const memberName = `${member.firstName} ${member.lastName}`;

    // Invoice amount is driven by the member's own membership type, falling
    // back to the org's default type for members with none set.
    const membershipTypeId: string | undefined = member.membershipTypeId ?? defaultTypeId ?? undefined;
    const baseAmount = membershipTypeId ? feesByType.get(membershipTypeId) : undefined;

    // No fee mapped for this member's type, or the mapped fee is 0 — no invoice.
    if (!baseAmount || baseAmount <= 0) {
      console.log(`Skipping ${memberId}: no positive fee mapped for membership type ${membershipTypeId ?? '(none)'}.`);
      continue;
    }

    // Check if invoice for this period already exists
    const existing = await db
      .collection('invoices')
      .where('memberId', '==', memberId)
      .where('period', '==', period)
      .limit(1)
      .get();

    if (!existing.empty) {
      console.log(`Invoice for ${period} already exists for member ${memberId} (doc: ${existing.docs[0].id})`);
      continue;
    }

    // Each invoice bills its own period only — unpaid prior invoices are never
    // rolled forward, they simply stay outstanding on their own.
    const invoiceRef = db.collection('invoices').doc();
    batch.set(invoiceRef, {
      memberId,
      memberName,
      baseAmount,
      pastDueAmount: 0,
      amount: baseAmount,
      period,
      invoiceDate: admin.firestore.Timestamp.fromDate(now),
      dueDate: admin.firestore.Timestamp.fromDate(dueDate),
      status: 'pending',
      // Members enrolled in auto-pay get it on by default for every new invoice
      autoPayEnabled: member.autoPayEnabled === true,
      generatedBy,
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
    });

    created++;

    if (member.fcmToken) {
      fcmTokens.push({ token: member.fcmToken, memberName });
    }

    // Most members are on the PWA, which never registers an FCM token, so SMS
    // is what actually reaches them.
    if (member.phone && !isTestPhoneNumber(member.phone)) {
      smsRecipients.push({
        phone: member.phone,
        body: member.autoPayEnabled === true
          ? `SACDO: Your ${period} invoice for ${money(baseAmount)} is ready. It will be charged automatically to your saved payment method — nothing to do.`
          : `SACDO: Your ${period} invoice for ${money(baseAmount)} is ready, due ${dateLabel(dueDate)}. Open the SACDO app to pay.`,
      });
    }
  }

  await batch.commit();

  // Send push notifications individually so each member sees their own amount
  for (const { token } of fcmTokens) {
    await admin.messaging().send({
      token,
      notification: {
        title: 'New Invoice Generated',
        body: `Your invoice for ${period} is ready. Please open the app to view the amount due.`,
      },
      data: { type: 'invoice', period },
    }).catch(() => {}); // ignore stale tokens
  }

  if (smsRecipients.length > 0) {
    const delivered = await sendBulkSMS(smsRecipients);
    console.log(`Invoice SMS for ${period}: delivered ${delivered}/${smsRecipients.length}.`);
  }

  // Charge any pending/overdue invoices that have auto-pay enabled
  await processAutoPayInvoices();

  return created;
}

// Scheduled: runs daily, generates invoices on the configured day
export const generateMonthlyInvoices = onSchedule(
  { schedule: 'every day 08:00', secrets: ['STRIPE_SECRET_KEY', ...TWILIO_SECRETS] },
  async () => {
  const configDoc = await db.collection('invoiceConfig').doc('default').get();
  if (!configDoc.exists) {
    console.log('No invoice config found, skipping generation.');
    return;
  }

  const config = configDoc.data() as InvoiceConfig;
  const now = new Date();

  if (now.getDate() !== config.generationDay) {
    console.log(`Today is day ${now.getDate()}, generation day is ${config.generationDay}. Skipping.`);
    return;
  }

  const membersSnap = await db
    .collection('users')
    .where('role', '==', 'Member')
    .where('status', '==', 'active')
    .get();

  const created = await buildAndCreateInvoices(membersSnap.docs as admin.firestore.DocumentSnapshot[], config, now, 'Auto Generated');
  console.log(`Monthly invoice generation complete. Created: ${created}`);
  }
);

// On-demand: admin triggers generation for one or all members
export const generateInvoicesOnDemand = onCall(
  { secrets: ['STRIPE_SECRET_KEY', ...TWILIO_SECRETS] },
  async (request) => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Authentication required.');

  const callerDoc = await db.collection('users').doc(request.auth.uid).get();
  if (!callerDoc.exists || !callerDoc.data()?.IsAdmin) {
    throw new HttpsError('permission-denied', 'Admins only.');
  }

  const callerData = callerDoc.data()!;
  const adminName = `${callerData.firstName} ${callerData.lastName}`;

  const configDoc = await db.collection('invoiceConfig').doc('default').get();
  if (!configDoc.exists) throw new HttpsError('failed-precondition', 'Invoice configuration not set up.');

  const config = configDoc.data() as InvoiceConfig;
  const { memberId, period } = request.data as { memberId?: string | null; period?: string | null };

  let invoiceDate: Date;
  if (period) {
    const match = period.match(/^(\d{4})-(\d{2})$/);
    if (!match) throw new HttpsError('invalid-argument', 'period must be in YYYY-MM format.');
    const year = parseInt(match[1], 10);
    const month = parseInt(match[2], 10);
    if (month < 1 || month > 12) throw new HttpsError('invalid-argument', 'Invalid month in period.');

    const now = new Date();
    const monthsFromNow =
      (year * 12 + (month - 1)) - (now.getFullYear() * 12 + now.getMonth());
    if (monthsFromNow < -PERIOD_MONTHS_BACK || monthsFromNow > PERIOD_MONTHS_FORWARD) {
      throw new HttpsError(
        'invalid-argument',
        `period must be within the last ${PERIOD_MONTHS_BACK} or next ${PERIOD_MONTHS_FORWARD} months.`
      );
    }

    invoiceDate = new Date(year, month - 1, 1);
  } else {
    invoiceDate = new Date();
  }

  let memberDocs: admin.firestore.DocumentSnapshot[];
  if (memberId) {
    const memberDoc = await db.collection('users').doc(memberId).get();
    if (!memberDoc.exists) throw new HttpsError('not-found', 'Member not found.');
    memberDocs = [memberDoc];
  } else {
    const snap = await db
      .collection('users')
      .where('role', '==', 'Member')
      .where('status', '==', 'active')
      .get();
    memberDocs = snap.docs;
  }

  const created = await buildAndCreateInvoices(memberDocs, config, invoiceDate, adminName);
  return { created };
});

// Confirms payment to the member however the invoice got settled — a member
// paying in the app, auto-pay, an admin recording a card payment, or an admin
// marking it paid by hand (which writes to Firestore directly from the client,
// so a document trigger is the only place that catches every path).
export const onInvoicePaid = onDocumentUpdated(
  { document: 'invoices/{invoiceId}', secrets: TWILIO_SECRETS },
  async (event) => {
    const before = event.data?.before.data();
    const after = event.data?.after.data();
    if (!before || !after) return;

    // Only on the transition into 'paid'
    if (before.status === 'paid' || after.status !== 'paid') return;

    // Back-dated bookkeeping corrections set this so the member is not told
    // about a payment they did not just make. See scripts/.
    if (after.suppressPaidNotification === true) {
      console.log(`Invoice ${event.params.invoiceId} marked paid with notifications suppressed.`);
      return;
    }

    const memberDoc = await db.collection('users').doc(after.memberId).get();
    const phone = memberDoc.data()?.phone;
    if (!phone || isTestPhoneNumber(phone)) return;

    const via = after.paymentMethod ? ` via ${after.paymentMethod}` : '';
    const body = `SACDO: Payment of ${money(after.amount)} received${via} for your ${after.period} invoice. Thank you!`;

    try {
      await sendSMS(phone, body);
      console.log(`Payment confirmation sent for invoice ${event.params.invoiceId}.`);
    } catch (err: any) {
      console.error(`Failed to SMS payment confirmation for ${event.params.invoiceId}:`, err?.message ?? err);
    }
  }
);
