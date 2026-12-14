import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, Plus, Pencil } from 'lucide-react';
import { getMembershipFees, upsertMembershipFee, getMembershipTypes } from '../../../services/members';
import { useAuthStore } from '../../../store/useAuthStore';
import type { MembershipFee, MembershipType } from '../../../types';

type Form = { membershipTypeId: string; amount: string; description: string };

export default function FeeConfigPage() {
  const navigate = useNavigate();
  const { user } = useAuthStore();
  const [fees, setFees] = useState<MembershipFee[]>([]);
  const [types, setTypes] = useState<MembershipType[]>([]);
  const [loading, setLoading] = useState(true);
  const [showDialog, setShowDialog] = useState(false);
  const [editingFee, setEditingFee] = useState<MembershipFee | null>(null);
  const [form, setForm] = useState<Form>({ membershipTypeId: '', amount: '', description: '' });
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');

  const typeName = (id: string) => types.find((t) => t.id === id)?.name ?? 'Unknown type';
  // Types that don't already have a fee mapped — the only ones selectable for a new fee.
  const unmappedTypes = types.filter((t) => !fees.some((f) => f.membershipTypeId === t.id));

  async function load() {
    setLoading(true);
    const [f, t] = await Promise.all([getMembershipFees(), getMembershipTypes()]);
    setFees(f);
    setTypes(t);
    setLoading(false);
  }
  useEffect(() => { load(); }, []);

  function openNew() { setEditingFee(null); setForm({ membershipTypeId: unmappedTypes[0]?.id ?? '', amount: '', description: '' }); setFormError(''); setShowDialog(true); }
  function openEdit(f: MembershipFee) { setEditingFee(f); setForm({ membershipTypeId: f.membershipTypeId, amount: f.amount.toString(), description: f.description }); setFormError(''); setShowDialog(true); }

  async function handleSave() {
    if (!form.membershipTypeId || !form.amount.trim()) { setFormError('Membership type and amount are required.'); return; }
    const amount = parseFloat(form.amount);
    if (isNaN(amount) || amount < 0) { setFormError('Amount must be zero or a positive number.'); return; }
    setSaving(true);
    try {
      await upsertMembershipFee(
        { id: editingFee?.id ?? undefined, membershipTypeId: form.membershipTypeId, amount, description: form.description.trim() },
        { id: user!.id, name: `${user!.firstName} ${user!.lastName}` },
        typeName(form.membershipTypeId)
      );
      setShowDialog(false);
      load();
    } catch { setFormError('Failed to save.'); }
    finally { setSaving(false); }
  }

  return (
    <div className="min-h-full bg-gray-100">
      <div className="bg-[#1a3a5c] px-4 py-4 safe-top flex justify-between items-center">
        <div className="flex items-center gap-3">
          <button onClick={() => navigate(-1)} className="text-white p-1"><ArrowLeft size={22} /></button>
          <h1 className="text-xl font-bold text-white">Fee Configuration</h1>
        </div>
        <button onClick={openNew} className="flex items-center gap-1 bg-[#c8a951] text-[#1a3a5c] text-sm font-semibold px-3 py-1.5 rounded-xl">
          <Plus size={16} /> Add
        </button>
      </div>
      <div className="p-4 flex flex-col gap-3">
        {loading ? [1,2].map((i) => <div key={i} className="bg-white rounded-xl h-16 animate-pulse" />) :
         fees.length === 0 ? <p className="text-center text-gray-400 mt-12">No fee types configured.</p> :
         fees.map((f) => (
          <div key={f.id} className="bg-white rounded-xl p-4 shadow-sm flex justify-between items-center">
            <div>
              <p className="font-semibold text-gray-800">{typeName(f.membershipTypeId)}</p>
              {f.description && <p className="text-sm text-gray-500">{f.description}</p>}
            </div>
            <div className="flex items-center gap-3">
              <p className="text-lg font-bold text-[#1a3a5c]">${f.amount.toFixed(2)}</p>
              <button onClick={() => openEdit(f)} className="p-1.5 rounded-lg border border-gray-200 text-gray-500"><Pencil size={15} /></button>
            </div>
          </div>
        ))}
      </div>

      {showDialog && (
        <div className="fixed inset-0 z-[200] bg-white flex flex-col">
          <div className="bg-[#1a3a5c] px-4 py-4 safe-top flex items-center gap-3 shrink-0">
            <button onClick={() => setShowDialog(false)} className="text-white p-1"><ArrowLeft size={22} /></button>
            <h2 className="text-lg font-semibold text-white">{editingFee ? 'Edit Fee' : 'New Fee Type'}</h2>
          </div>
          <div className="flex-1 overflow-y-auto px-6 py-6">
            <div className="mb-4">
              <label className="block text-sm text-gray-600 mb-1">Membership Type *</label>
              {editingFee ? (
                <p className="w-full border border-gray-200 bg-gray-50 rounded-xl px-3 py-3 text-sm text-gray-600">{typeName(form.membershipTypeId)}</p>
              ) : (
                <select value={form.membershipTypeId} onChange={(e) => setForm({ ...form, membershipTypeId: e.target.value })}
                  className="w-full border border-gray-300 rounded-xl px-3 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-[#1a3a5c] bg-white">
                  {unmappedTypes.length === 0
                    ? <option value="">No unmapped membership types</option>
                    : unmappedTypes.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                </select>
              )}
            </div>
            <div className="mb-4">
              <label className="block text-sm text-gray-600 mb-1">Amount ($) *</label>
              <input type="number" placeholder="0.00" value={form.amount}
                onChange={(e) => setForm({ ...form, amount: e.target.value })}
                className="w-full border border-gray-300 rounded-xl px-3 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-[#1a3a5c]" />
              <p className="text-xs text-gray-400 mt-1">A $0.00 fee means members of this type are never invoiced.</p>
            </div>
            <div className="mb-4">
              <label className="block text-sm text-gray-600 mb-1">Description</label>
              <input type="text" value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                className="w-full border border-gray-300 rounded-xl px-3 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-[#1a3a5c]" />
            </div>
            {formError && <p className="text-red-600 text-sm">{formError}</p>}
          </div>
          <div className="shrink-0 px-6 py-4 border-t border-gray-200 flex gap-3 safe-bottom bg-white">
            <button onClick={() => setShowDialog(false)} className="flex-1 py-3 rounded-xl border border-gray-300 text-gray-600 text-sm font-medium">Cancel</button>
            <button onClick={handleSave} disabled={saving} className="flex-1 py-3 rounded-xl bg-[#1a3a5c] text-white text-sm font-semibold disabled:opacity-60">{saving ? 'Saving…' : 'Save'}</button>
          </div>
        </div>
      )}
    </div>
  );
}
