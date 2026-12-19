import {
  collection,
  doc,
  addDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  getDocs,
  query,
  where,
  orderBy,
  limit,
  serverTimestamp,
  Timestamp,
  writeBatch,
} from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { db, functions, Collections } from '../firebase';
import { logAuditEntry } from './audit';
import type { User, RegistrationRequest, MembershipFee, MembershipType, PaymentType, Payment, Event } from '../types';

// ─── Registration ────────────────────────────────────────────────────────────

export async function submitRegistrationRequest(data: {
  firstName: string;
  lastName: string;
  phone: string;
  email: string;
}): Promise<void> {
  await addDoc(collection(db, Collections.REGISTRATION_REQUESTS), {
    ...data,
    status: 'pending',
    submittedAt: serverTimestamp(),
  });
}

export async function getPendingRequests(): Promise<RegistrationRequest[]> {
  const q = query(
    collection(db, Collections.REGISTRATION_REQUESTS),
    where('status', '==', 'pending'),
    orderBy('submittedAt', 'desc')
  );
  const snap = await getDocs(q);
  return snap.docs.map((d) => ({
    id: d.id,
    firstName: d.data().firstName,
    lastName: d.data().lastName,
    phone: d.data().phone,
    email: d.data().email,
    status: d.data().status,
    rejectionReason: d.data().rejectionReason,
    submittedAt: d.data().submittedAt?.toDate(),
    reviewedAt: d.data().reviewedAt?.toDate(),
    reviewedBy: d.data().reviewedBy,
  }));
}

export async function approveRegistration(requestId: string, adminId: string): Promise<void> {
  const fn = httpsCallable(functions, 'approveRegistration');
  await fn({ requestId, adminId });
}

export async function rejectRegistration(requestId: string, adminId: string, reason: string): Promise<void> {
  const fn = httpsCallable(functions, 'rejectRegistration');
  await fn({ requestId, adminId, reason });
}

// ─── Members ─────────────────────────────────────────────────────────────────

export async function getAllMembers(): Promise<User[]> {
  const q = query(
    collection(db, Collections.USERS),
    where('role', '==', 'Member'),
    orderBy('lastName')
  );
  const snap = await getDocs(q);
  // Admin accounts created by hand in the Firebase console can be missing
  // fields that approveRegistration always writes, so default them rather than
  // handing undefined to callers that expect strings.
  return snap.docs.map((d) => ({
    id: d.id,
    firstName: d.data().firstName ?? '',
    lastName: d.data().lastName ?? '',
    phone: d.data().phone ?? '',
    email: d.data().email ?? '',
    role: d.data().role,
    isAdmin: d.data().IsAdmin ?? false,
    status: d.data().status,
    createdAt: d.data().createdAt?.toDate(),
    membershipTypeId: d.data().membershipTypeId,
  }));
}

export async function updateMember(
  memberId: string,
  data: { firstName: string; lastName: string; phone: string; email: string; isAdmin: boolean; status: 'active' | 'inactive' }
): Promise<void> {
  await updateDoc(doc(db, Collections.USERS, memberId), {
    firstName: data.firstName,
    lastName: data.lastName,
    phone: data.phone,
    email: data.email,
    IsAdmin: data.isAdmin,
    status: data.status,
  });
}

/**
 * Changes a member's membership type and reprices their outstanding invoices
 * to match — routed through a Cloud Function because it touches two
 * collections (users + invoices) and needs the fee mapping looked up server-side.
 */
export async function setMemberMembershipType(
  memberId: string,
  membershipTypeId: string,
  admin: { id: string; name: string },
  context: { memberName: string; oldTypeName: string | null; newTypeName: string }
): Promise<{ updatedInvoices: number; feeAmount: number | null }> {
  const fn = httpsCallable(functions, 'setMemberMembershipType');
  const result = await fn({ memberId, membershipTypeId });
  const data = result.data as { updatedInvoices: number; feeAmount: number | null };

  // The type change and invoice repricing already happened server-side above —
  // don't let a flaky audit-log write make a successful change look failed.
  logAuditEntry({
    adminId: admin.id,
    adminName: admin.name,
    action: 'member_membership_type_changed',
    collection: Collections.USERS,
    itemId: memberId,
    itemDescription: context.memberName,
    changes: [{ field: 'membershipType', oldValue: context.oldTypeName, newValue: context.newTypeName }],
  }).catch((err) => console.error('Failed to write audit log for membership type change:', err));

  return data;
}

// ─── Payments ─────────────────────────────────────────────────────────────────

export async function getMemberPayments(memberId: string): Promise<Payment[]> {
  const q = query(
    collection(db, Collections.PAYMENTS),
    where('memberId', '==', memberId),
    orderBy('paymentDate', 'desc')
  );
  const snap = await getDocs(q);
  return snap.docs.map((d) => ({
    id: d.id,
    memberId: d.data().memberId,
    amount: d.data().amount,
    paymentDate: d.data().paymentDate?.toDate(),
    recordedBy: d.data().recordedBy,
    membershipType: d.data().membershipType,
    paymentType: d.data().paymentType,
    notes: d.data().notes,
  }));
}

// ─── Payment Types ────────────────────────────────────────────────────────────

export async function getPaymentTypes(): Promise<PaymentType[]> {
  const q = query(collection(db, Collections.PAYMENT_TYPES), orderBy('name'));
  const snap = await getDocs(q);
  return snap.docs.map((d) => ({ id: d.id, name: d.data().name as string }));
}

export async function upsertPaymentType(
  pt: { id?: string; name: string },
  admin: { id: string; name: string }
): Promise<void> {
  const { id, name } = pt;
  if (id) {
    const old = (await getDocs(query(collection(db, Collections.PAYMENT_TYPES), where('__name__', '==', id)))).docs[0]?.data()?.name ?? null;
    await updateDoc(doc(db, Collections.PAYMENT_TYPES, id), { name });
    if (old !== name) {
      await logAuditEntry({ adminId: admin.id, adminName: admin.name, action: 'payment_type_updated', collection: Collections.PAYMENT_TYPES, itemId: id, itemDescription: name, changes: [{ field: 'name', oldValue: old, newValue: name }] });
    }
  } else {
    const ref = await addDoc(collection(db, Collections.PAYMENT_TYPES), { name });
    await logAuditEntry({ adminId: admin.id, adminName: admin.name, action: 'payment_type_created', collection: Collections.PAYMENT_TYPES, itemId: ref.id, itemDescription: name, changes: [{ field: 'name', oldValue: null, newValue: name }] });
  }
}

export async function deletePaymentType(id: string, admin: { id: string; name: string }): Promise<void> {
  const snap = await getDocs(query(collection(db, Collections.PAYMENT_TYPES), where('__name__', '==', id)));
  const oldName = snap.docs[0]?.data()?.name ?? id;
  await deleteDoc(doc(db, Collections.PAYMENT_TYPES, id));
  await logAuditEntry({ adminId: admin.id, adminName: admin.name, action: 'payment_type_deleted', collection: Collections.PAYMENT_TYPES, itemId: id, itemDescription: oldName, changes: [{ field: 'name', oldValue: oldName, newValue: null }] });
}

// ─── Membership Types ─────────────────────────────────────────────────────────

export async function getMembershipTypes(): Promise<MembershipType[]> {
  const q = query(collection(db, Collections.MEMBERSHIP_TYPES), orderBy('name'));
  const snap = await getDocs(q);
  return snap.docs.map((d) => ({
    id: d.id,
    name: d.data().name,
    description: d.data().description ?? '',
    isDefault: d.data().isDefault ?? false,
    createdAt: d.data().createdAt?.toDate(),
    updatedAt: d.data().updatedAt?.toDate(),
  }));
}

/**
 * Only one membership type may be the default. When `isDefault` is true, every
 * other type's flag is cleared in the same batch so the invariant always holds.
 */
export async function upsertMembershipType(
  mt: { id?: string; name: string; description: string; isDefault: boolean },
  admin: { id: string; name: string }
): Promise<void> {
  const { id, ...fields } = mt;
  const batch = writeBatch(db);

  if (fields.isDefault) {
    const othersSnap = await getDocs(collection(db, Collections.MEMBERSHIP_TYPES));
    othersSnap.docs.forEach((d) => {
      if (d.id !== id && d.data().isDefault === true) {
        batch.update(d.ref, { isDefault: false });
      }
    });
  }

  if (id) {
    batch.set(doc(db, Collections.MEMBERSHIP_TYPES, id), { ...fields, updatedAt: serverTimestamp() }, { merge: true });
    await batch.commit();
    await logAuditEntry({ adminId: admin.id, adminName: admin.name, action: 'membership_type_updated', collection: Collections.MEMBERSHIP_TYPES, itemId: id, itemDescription: fields.name, changes: [{ field: 'name', oldValue: null, newValue: fields.name }] });
  } else {
    const ref = doc(collection(db, Collections.MEMBERSHIP_TYPES));
    batch.set(ref, { ...fields, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
    await batch.commit();
    await logAuditEntry({ adminId: admin.id, adminName: admin.name, action: 'membership_type_created', collection: Collections.MEMBERSHIP_TYPES, itemId: ref.id, itemDescription: fields.name, changes: [{ field: 'name', oldValue: null, newValue: fields.name }] });
  }
}

export async function deleteMembershipType(mt: MembershipType, admin: { id: string; name: string }): Promise<void> {
  if (mt.isDefault) throw new Error('Cannot delete the default membership type. Make another type the default first.');

  const [inUseSnap, feeSnap] = await Promise.all([
    getDocs(query(collection(db, Collections.USERS), where('membershipTypeId', '==', mt.id), limit(1))),
    getDocs(query(collection(db, Collections.MEMBERSHIP_FEES), where('membershipTypeId', '==', mt.id), limit(1))),
  ]);
  if (!inUseSnap.empty) throw new Error('Cannot delete a membership type that is assigned to members.');

  const batch = writeBatch(db);
  batch.delete(doc(db, Collections.MEMBERSHIP_TYPES, mt.id));
  feeSnap.docs.forEach((d) => batch.delete(d.ref));
  await batch.commit();
  await logAuditEntry({ adminId: admin.id, adminName: admin.name, action: 'membership_type_deleted', collection: Collections.MEMBERSHIP_TYPES, itemId: mt.id, itemDescription: mt.name, changes: [{ field: 'name', oldValue: mt.name, newValue: null }] });
}

// ─── Membership Fees ──────────────────────────────────────────────────────────

export async function getMembershipFees(): Promise<MembershipFee[]> {
  const snap = await getDocs(collection(db, Collections.MEMBERSHIP_FEES));
  return snap.docs.map((d) => ({
    id: d.id,
    membershipTypeId: d.data().membershipTypeId,
    amount: d.data().amount,
    description: d.data().description,
    updatedAt: d.data().updatedAt?.toDate(),
  }));
}

export async function upsertMembershipFee(
  fee: Omit<MembershipFee, 'id' | 'updatedAt'> & { id?: string },
  admin: { id: string; name: string },
  membershipTypeName: string
): Promise<void> {
  const { id, ...fields } = fee;
  const payload = { ...fields, updatedAt: serverTimestamp() };
  if (id) {
    await setDoc(doc(db, Collections.MEMBERSHIP_FEES, id), payload, { merge: true });
    await logAuditEntry({ adminId: admin.id, adminName: admin.name, action: 'fee_updated', collection: Collections.MEMBERSHIP_FEES, itemId: id, itemDescription: membershipTypeName, changes: [{ field: 'amount', oldValue: null, newValue: fields.amount }] });
  } else {
    const ref = await addDoc(collection(db, Collections.MEMBERSHIP_FEES), payload);
    await logAuditEntry({ adminId: admin.id, adminName: admin.name, action: 'fee_created', collection: Collections.MEMBERSHIP_FEES, itemId: ref.id, itemDescription: membershipTypeName, changes: [{ field: 'amount', oldValue: null, newValue: fields.amount }] });
  }
}

// ─── Events ───────────────────────────────────────────────────────────────────

export async function getEvents(): Promise<Event[]> {
  const q = query(collection(db, Collections.EVENTS), orderBy('startDate', 'asc'));
  const snap = await getDocs(q);
  return snap.docs.map((d) => ({
    id: d.id,
    title: d.data().title,
    description: d.data().description,
    startDate: d.data().startDate?.toDate(),
    endDate: d.data().endDate?.toDate(),
    location: d.data().location,
    createdBy: d.data().createdBy,
  }));
}

export async function upsertEvent(event: Partial<Event> & { id?: string }): Promise<void> {
  const { id, ...fields } = event;
  const payload = {
    ...fields,
    startDate: fields.startDate ? Timestamp.fromDate(fields.startDate) : undefined,
    endDate: fields.endDate ? Timestamp.fromDate(fields.endDate) : undefined,
  };
  if (id) {
    await setDoc(doc(db, Collections.EVENTS, id), payload, { merge: true });
  } else {
    await addDoc(collection(db, Collections.EVENTS), payload);
  }
}

export async function deleteEvent(eventId: string): Promise<void> {
  await deleteDoc(doc(db, Collections.EVENTS, eventId));
}

export interface MemberWithoutAutoPay {
  id: string;
  firstName: string;
  lastName: string;
  phone: string;
  membershipTypeName: string;
  fee: number;
  hasSavedCard: boolean;
}

/**
 * Billed members who have not enrolled in auto-pay: active Members whose
 * membership type (or the default type, when they have none) maps to a fee
 * above zero. Mirrors findMembersWithoutAutoPay in
 * functions/src/payments/autoPayReminders.ts, which picks the SMS recipients.
 */
export async function getMembersWithoutAutoPay(): Promise<MemberWithoutAutoPay[]> {
  const [membersSnap, fees, types] = await Promise.all([
    getDocs(query(
      collection(db, Collections.USERS),
      where('role', '==', 'Member'),
      where('status', '==', 'active')
    )),
    getMembershipFees(),
    getMembershipTypes(),
  ]);

  const feeByType = new Map(fees.map((f) => [f.membershipTypeId, f.amount ?? 0]));
  const typeName = new Map(types.map((t) => [t.id, t.name]));
  const defaultTypeId = types.find((t) => t.isDefault)?.id;

  const result: MemberWithoutAutoPay[] = [];
  membersSnap.docs.forEach((d) => {
    const m = d.data();
    if (m.autoPayEnabled === true) return;
    const typeId: string | undefined = m.membershipTypeId ?? defaultTypeId;
    const fee = typeId ? feeByType.get(typeId) ?? 0 : 0;
    if (fee <= 0) return;
    result.push({
      id: d.id,
      firstName: m.firstName ?? '',
      lastName: m.lastName ?? '',
      phone: m.phone ?? '',
      membershipTypeName: typeName.get(typeId!) ?? '—',
      fee,
      hasSavedCard: !!m.stripePaymentMethodId,
    });
  });
  return result.sort((a, b) => a.lastName.localeCompare(b.lastName) || a.firstName.localeCompare(b.firstName));
}

/** Texts every billed member who is not enrolled in auto-pay. Admin only. */
export async function sendAutoPayReminders(): Promise<{ sent: number; failed: number; skipped: number }> {
  const fn = httpsCallable(functions, 'sendAutoPayReminders');
  const result = await fn({});
  return result.data as { sent: number; failed: number; skipped: number };
}
