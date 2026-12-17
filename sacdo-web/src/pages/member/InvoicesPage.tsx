import { useEffect, useState, useCallback } from 'react';
import { Link, useLocation } from 'react-router-dom';
import clsx from 'clsx';
import { useAuthStore } from '../../store/useAuthStore';
import { getMemberInvoices, createPaymentIntent } from '../../services/invoices';
import PaymentModal from '../../components/PaymentModal';
import type { Invoice } from '../../types';

const fmt = (n: number) => n.toLocaleString('en-US', { style: 'currency', currency: 'USD' });

const STATUS_STYLES: Record<string, string> = {
  pending:  'bg-yellow-100 text-yellow-800',
  paid:     'bg-green-100 text-green-800',
  overdue:  'bg-red-100 text-red-800',
};

interface PaymentState {
  clientSecret: string;
  invoiceId: string;
}

export default function MemberInvoicesPage() {
  const { user } = useAuthStore();
  // Auto-pay is managed on the profile; admins reach theirs under /admin.
  const profilePath = useLocation().pathname.startsWith('/admin') ? '/admin/profile' : '/member/profile';
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [loading, setLoading] = useState(true);
  const [payment, setPayment] = useState<PaymentState | null>(null);
  const [actionId, setActionId] = useState<string | null>(null); // invoice being acted on

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setInvoices(await getMemberInvoices(user!.id));
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => { load(); }, [load]);

  async function handlePayNow(invoice: Invoice) {
    setActionId(invoice.id);
    try {
      const { clientSecret } = await createPaymentIntent(invoice.id);
      setPayment({ clientSecret, invoiceId: invoice.id });
    } catch {
      alert('Failed to start payment. Please try again.');
    } finally {
      setActionId(null);
    }
  }

  async function handlePaymentSuccess() {
    setPayment(null);
    await load();
  }

  return (
    <div className="min-h-full bg-gray-100">
      <div className="bg-[#1a3a5c] px-4 py-4 safe-top">
        <h1 className="text-xl font-bold text-white">Invoices</h1>
      </div>

      <div className="p-4 flex flex-col gap-3">
        {loading ? (
          [1, 2, 3].map((i) => (
            <div key={i} className="bg-white rounded-xl p-4 animate-pulse h-32" />
          ))
        ) : invoices.length === 0 ? (
          <p className="text-center text-gray-400 mt-12">No invoices found.</p>
        ) : (
          invoices.map((invoice) => (
            <div key={invoice.id} className="bg-white rounded-xl p-4 shadow-sm">
              {/* Header row */}
              <div className="flex justify-between items-center mb-2">
                <p className="font-semibold text-gray-800">{invoice.period}</p>
                <span className={clsx('text-xs font-medium px-2 py-0.5 rounded-full', STATUS_STYLES[invoice.status])}>
                  {invoice.status.toUpperCase()}
                </span>
              </div>

              {/* Amount */}
              <p className="text-xl font-extrabold text-gray-900 mb-1">
                {fmt(invoice.amount)}
              </p>
              {invoice.pastDueAmount > 0 && (
                <div className="flex gap-4 text-xs text-red-600 mb-2">
                  <span>Current: {fmt(invoice.baseAmount)}</span>
                  <span>Past Due: {fmt(invoice.pastDueAmount)}</span>
                </div>
              )}

              {/* Dates */}
              <p className="text-xs text-gray-400">
                Invoiced {invoice.invoiceDate?.toLocaleDateString()} · Due {invoice.dueDate?.toLocaleDateString()}
              </p>
              {invoice.status === 'paid' && invoice.paidDate && (
                <p className="text-xs text-green-600 mt-1">
                  Paid {invoice.paidDate.toLocaleDateString()}
                  {invoice.paymentMethod ? ` via ${invoice.paymentMethod}` : ''}
                </p>
              )}

              {/* Actions for unpaid invoices */}
              {invoice.status !== 'paid' && (
                <div className="mt-3 pt-3 border-t border-gray-100 flex items-center justify-between gap-3">
                  {/* Auto Pay status — enrollment is managed on the Profile page */}
                  {invoice.autoPayEnabled ? (
                    <Link to={profilePath} className="text-xs font-medium text-[#1a3a5c] bg-blue-50 px-2 py-1 rounded-full">
                      Auto Pay on
                    </Link>
                  ) : (
                    <Link to={profilePath} className="text-xs text-gray-400 underline">
                      Set up Auto Pay
                    </Link>
                  )}

                  {/* Pay Now */}
                  <button
                    onClick={() => handlePayNow(invoice)}
                    disabled={actionId !== null}
                    className="px-4 py-2 rounded-xl bg-[#1a3a5c] text-white text-sm font-semibold disabled:opacity-60"
                  >
                    {actionId === invoice.id ? 'Loading…' : 'Pay Now'}
                  </button>
                </div>
              )}
            </div>
          ))
        )}
      </div>

      {/* Stripe payment modal */}
      {payment && (
        <PaymentModal
          clientSecret={payment.clientSecret}
          mode="payment"
          onSuccess={handlePaymentSuccess}
          onClose={() => setPayment(null)}
        />
      )}
    </div>
  );
}
