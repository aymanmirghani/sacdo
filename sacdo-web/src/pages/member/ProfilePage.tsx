import clsx from 'clsx';
import { useAuthStore } from '../../store/useAuthStore';
import { signOut, loadCurrentUser } from '../../services/auth';
import { isBiometricEnabled, disableBiometric } from '../../services/biometric';
import { getMembershipTypes } from '../../services/members';
import { setAutoPayEnrollment, createSetupIntent } from '../../services/invoices';
import PaymentModal from '../../components/PaymentModal';
import { useEffect, useState } from 'react';
import type { MembershipType } from '../../types';

export default function MemberProfilePage() {
  const { user, clear, setUser } = useAuthStore();
  const [biometricEnabled, setBiometricEnabled] = useState(isBiometricEnabled());
  const [types, setTypes] = useState<MembershipType[]>([]);
  const [autoPayBusy, setAutoPayBusy] = useState(false);
  const [autoPayError, setAutoPayError] = useState('');
  const [setupSecret, setSetupSecret] = useState<string | null>(null);

  useEffect(() => { getMembershipTypes().then(setTypes); }, []);

  // The signed-in user is cached from login; re-read it so auto-pay and the
  // saved card reflect any change made since (e.g. by an admin or a webhook).
  async function refreshUser() {
    const fresh = await loadCurrentUser();
    if (fresh) setUser(fresh);
  }
  useEffect(() => {
    loadCurrentUser().then((fresh) => { if (fresh) setUser(fresh); });
  }, [setUser]);

  if (!user) return null;

  const membershipTypeName = types.find((t) => t.id === user.membershipTypeId)?.name ?? '—';

  async function handleSignOut() {
    await signOut();
    clear();
  }

  async function handleToggleAutoPay() {
    if (!user) return;
    const next = !user.autoPayEnabled;
    setAutoPayError('');
    setAutoPayBusy(true);
    try {
      if (next && !user.stripePaymentMethodId) {
        // No saved card — collect one first; enrollment completes on success.
        const { setupIntentClientSecret } = await createSetupIntent(undefined, true);
        setSetupSecret(setupIntentClientSecret);
      } else {
        // Member-level setting: applies to invoices generated from now on.
        await setAutoPayEnrollment(next);
        setUser({ ...user, autoPayEnabled: next });
      }
    } catch {
      setAutoPayError('Failed to update Auto Pay. Please try again.');
    } finally {
      setAutoPayBusy(false);
    }
  }

  async function handleCardSaved() {
    setSetupSecret(null);
    setAutoPayBusy(true);
    try {
      // The setup_intent.succeeded webhook enrolls too; enroll here so the
      // switch reflects it without waiting on the webhook.
      await setAutoPayEnrollment(true);
      setUser({ ...user!, autoPayEnabled: true });
      await refreshUser();
    } catch {
      setAutoPayError('Your card was saved, but enabling Auto Pay failed. Please try again.');
    } finally {
      setAutoPayBusy(false);
    }
  }

  function handleDisableBiometric() {
    disableBiometric();
    setBiometricEnabled(false);
  }

  return (
    <div className="min-h-full bg-gray-100">
      <div className="bg-[#1a3a5c] px-4 py-4 safe-top">
        <h1 className="text-xl font-bold text-white">Profile</h1>
      </div>

      <div className="p-4 flex flex-col gap-4">
        {/* Identity card */}
        <div className="bg-white rounded-2xl p-4 shadow-sm">
          <div className="flex items-center gap-4 mb-4">
            <div className="w-14 h-14 rounded-full bg-[#1a3a5c] flex items-center justify-center flex-shrink-0">
              <span className="text-2xl font-bold text-[#c8a951]">
                {user.firstName[0]}{user.lastName[0]}
              </span>
            </div>
            <div>
              <p className="text-lg font-bold text-gray-800">{user.firstName} {user.lastName}</p>
              <span className="text-xs font-medium bg-green-100 text-green-700 px-2 py-0.5 rounded-full">
                {user.role}
              </span>
            </div>
          </div>

          <div className="flex flex-col gap-3">
            {[
              { label: 'Phone',            value: user.phone },
              { label: 'Email',            value: user.email },
              { label: 'Membership Type',  value: membershipTypeName },
              { label: 'Member since',     value: user.createdAt?.toLocaleDateString() },
              { label: 'Status',           value: user.status },
            ].map(({ label, value }) => (
              <div key={label}>
                <p className="text-xs text-gray-400 mb-0.5">{label}</p>
                <p className="text-sm text-gray-800">{value}</p>
              </div>
            ))}
          </div>
        </div>

        {/* Auto Pay */}
        <div className="bg-white rounded-2xl p-4 shadow-sm">
          <div className="flex items-center justify-between gap-4">
            <div>
              <p className="text-sm font-medium text-gray-800">Auto Pay</p>
              <p className="text-xs text-gray-400">
                {user.stripePaymentMethodId ? 'Card on file' : 'No card on file — you will be asked to add one'}
              </p>
            </div>
            <button
              onClick={handleToggleAutoPay}
              disabled={autoPayBusy}
              aria-label={user.autoPayEnabled ? 'Turn off Auto Pay' : 'Turn on Auto Pay'}
              className={clsx(
                'relative w-10 h-6 rounded-full transition-colors flex-shrink-0 disabled:opacity-50',
                user.autoPayEnabled ? 'bg-[#1a3a5c]' : 'bg-gray-300'
              )}
            >
              <span className={clsx(
                'absolute top-0.5 w-5 h-5 bg-white rounded-full shadow transition-transform',
                user.autoPayEnabled ? 'translate-x-4' : 'translate-x-0.5'
              )} />
            </button>
          </div>
          <p className="text-xs text-gray-500 mt-3">
            {user.autoPayEnabled
              ? 'Each new monthly invoice is charged to your saved card on the day it is issued. Invoices issued before you turned on Auto Pay are not charged automatically — please pay those from the Invoices page.'
              : 'Turn on to have each new monthly invoice charged to your saved card on the day it is issued. Invoices already issued are not affected.'}
          </p>
          {autoPayError && <p className="text-red-600 text-xs mt-2">{autoPayError}</p>}
        </div>

        {/* Biometric setting */}
        {biometricEnabled && (
          <div className="bg-white rounded-2xl p-4 shadow-sm flex items-center justify-between">
            <div>
              <p className="text-sm font-medium text-gray-800">Biometric Login</p>
              <p className="text-xs text-gray-400">Enabled on this device</p>
            </div>
            <button
              onClick={handleDisableBiometric}
              className="text-xs text-red-500 border border-red-200 px-3 py-1.5 rounded-lg"
            >
              Disable
            </button>
          </div>
        )}

        <button
          onClick={handleSignOut}
          className="w-full py-3 rounded-xl border border-gray-300 text-gray-600 font-medium"
        >
          Sign Out
        </button>
      </div>

      {setupSecret && (
        <PaymentModal
          clientSecret={setupSecret}
          mode="setup"
          title="Set Up Auto Pay"
          subtitle="Save a card to be charged automatically for your monthly invoices."
          onSuccess={handleCardSaved}
          onClose={() => setSetupSecret(null)}
        />
      )}
    </div>
  );
}
