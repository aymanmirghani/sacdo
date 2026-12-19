import { useEffect, useState, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, MessageSquare } from 'lucide-react';
import {
  getMembersWithoutAutoPay,
  sendAutoPayReminders,
  type MemberWithoutAutoPay,
} from '../../services/members';

const fmt = (n: number) => n.toLocaleString('en-US', { style: 'currency', currency: 'USD' });

export default function AutoPayRemindersPage() {
  const navigate = useNavigate();
  const [members, setMembers] = useState<MemberWithoutAutoPay[]>([]);
  const [loading, setLoading] = useState(true);
  const [confirming, setConfirming] = useState(false);
  const [sending, setSending] = useState(false);
  const [resultMsg, setResultMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setMembers(await getMembersWithoutAutoPay());
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  async function handleSend() {
    setConfirming(false);
    setSending(true);
    setResultMsg('');
    setErrorMsg('');
    try {
      const { sent, failed, skipped } = await sendAutoPayReminders();
      const parts = [`Reminder sent to ${sent} member${sent === 1 ? '' : 's'}.`];
      if (failed > 0) parts.push(`${failed} could not be delivered.`);
      if (skipped > 0) parts.push(`${skipped} skipped (no phone number).`);
      setResultMsg(parts.join(' '));
    } catch {
      setErrorMsg('Failed to send reminders. Please try again.');
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="min-h-full bg-gray-100">
      <div className="bg-[#1a3a5c] px-4 py-4 safe-top flex items-center gap-3">
        <button onClick={() => navigate(-1)} className="text-white p-1" aria-label="Back">
          <ArrowLeft size={22} />
        </button>
        <h1 className="text-xl font-bold text-white">Not Enrolled in Auto Pay</h1>
      </div>

      {/* Send reminders */}
      <div className="bg-white px-4 py-3 border-b border-gray-100">
        {confirming ? (
          <div className="flex flex-col gap-2">
            <p className="text-sm text-gray-700">
              Send an Auto Pay reminder text to {members.length} member{members.length === 1 ? '' : 's'}?
            </p>
            <div className="flex gap-2">
              <button onClick={() => setConfirming(false)}
                className="flex-1 py-2.5 rounded-xl border border-gray-300 text-gray-600 text-sm font-medium">
                Cancel
              </button>
              <button onClick={handleSend}
                className="flex-1 py-2.5 rounded-xl bg-[#1a3a5c] text-white text-sm font-semibold">
                Send
              </button>
            </div>
          </div>
        ) : (
          <button
            onClick={() => { setResultMsg(''); setErrorMsg(''); setConfirming(true); }}
            disabled={loading || sending || members.length === 0}
            className="w-full py-3 rounded-xl bg-[#1a3a5c] text-white font-semibold flex items-center justify-center gap-2 disabled:opacity-50"
          >
            <MessageSquare size={18} />
            {sending ? 'Sending…' : 'Send Auto Pay Reminders'}
          </button>
        )}
        {resultMsg && <p className="text-green-600 text-sm mt-2">{resultMsg}</p>}
        {errorMsg && <p className="text-red-600 text-sm mt-2">{errorMsg}</p>}
        {!loading && (
          <p className="text-xs text-gray-400 mt-2">
            {members.length} active member{members.length === 1 ? '' : 's'} with a membership fee above $0 not enrolled in Auto Pay.
          </p>
        )}
      </div>

      <div className="p-4 flex flex-col gap-3">
        {loading ? (
          [1, 2, 3].map((i) => <div key={i} className="bg-white rounded-xl h-20 animate-pulse" />)
        ) : members.length === 0 ? (
          <p className="text-center text-gray-400 mt-12">Every billed member is enrolled in Auto Pay.</p>
        ) : (
          members.map((m) => (
            <button key={m.id} onClick={() => navigate(`/admin/members/${m.id}`)}
              className="bg-white rounded-xl p-4 shadow-sm text-left w-full">
              <div className="flex justify-between items-start">
                <p className="font-semibold text-gray-800">{m.firstName} {m.lastName}</p>
                <p className="text-sm font-semibold text-gray-700">{fmt(m.fee)}/mo</p>
              </div>
              <p className="text-sm text-gray-500">{m.phone || 'No phone number'}</p>
              <div className="flex gap-2 mt-1.5">
                <span className="text-xs bg-gray-100 text-gray-600 px-2 py-0.5 rounded-full">{m.membershipTypeName}</span>
                {m.hasSavedCard && (
                  <span className="text-xs bg-blue-50 text-[#1a3a5c] px-2 py-0.5 rounded-full">Card on file</span>
                )}
              </div>
            </button>
          ))
        )}
      </div>
    </div>
  );
}
