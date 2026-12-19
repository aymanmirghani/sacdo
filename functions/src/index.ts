import * as admin from 'firebase-admin';

admin.initializeApp();

export { sendEmailOTP, verifyEmailOTP } from './auth/emailOTP';
export { sendPhoneOTP, verifyPhoneOTP } from './auth/phoneOTP';
export { onNewRegistrationRequest, approveRegistration, rejectRegistration } from './members/registration';
export { setMemberMembershipType } from './members/membershipType';
export { generateMonthlyInvoices, generateInvoicesOnDemand, onInvoicePaid } from './invoices/invoices';
export { createPaymentIntent, createSetupIntent, setAutoPayEnrollment, handleStripeWebhook } from './payments/stripe';
export { sendAutoPayReminders } from './payments/autoPayReminders';
