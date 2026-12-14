import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, Plus, Pencil, Trash2 } from 'lucide-react';
import { getMembershipTypes, upsertMembershipType, deleteMembershipType } from '../../../services/members';
import { useAuthStore } from '../../../store/useAuthStore';
import type { MembershipType } from '../../../types';

type Form = { name: string; description: string; isDefault: boolean };

const EMPTY_FORM: Form = { name: '', description: '', isDefault: false };

export default function MembershipTypesPage() {
  const navigate = useNavigate();
  const { user } = useAuthStore();
  const [types, setTypes] = useState<MembershipType[]>([]);
  const [loading, setLoading] = useState(true);
  const [showDialog, setShowDialog] = useState(false);
  const [editingType, setEditingType] = useState<MembershipType | null>(null);
  const [form, setForm] = useState<Form>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<MembershipType | null>(null);
  const [deleteError, setDeleteError] = useState('');
  const [deleting, setDeleting] = useState(false);

  async function load() { setLoading(true); setTypes(await getMembershipTypes()); setLoading(false); }
  useEffect(() => { load(); }, []);

  function openNew() { setEditingType(null); setForm(EMPTY_FORM); setFormError(''); setShowDialog(true); }
  function openEdit(t: MembershipType) {
    setEditingType(t);
    setForm({ name: t.name, description: t.description, isDefault: t.isDefault });
    setFormError('');
    setShowDialog(true);
  }

  async function handleSave() {
    if (!form.name.trim()) { setFormError('Name is required.'); return; }
    setSaving(true);
    try {
      await upsertMembershipType(
        { id: editingType?.id, name: form.name.trim(), description: form.description.trim(), isDefault: form.isDefault },
        { id: user!.id, name: `${user!.firstName} ${user!.lastName}` }
      );
      setShowDialog(false);
      load();
    } catch { setFormError('Failed to save.'); }
    finally { setSaving(false); }
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    setDeleteError('');
    try {
      await deleteMembershipType(deleteTarget, { id: user!.id, name: `${user!.firstName} ${user!.lastName}` });
      setTypes((p) => p.filter((t) => t.id !== deleteTarget.id));
      setDeleteTarget(null);
    } catch (e) { setDeleteError(e instanceof Error ? e.message : 'Failed to delete.'); }
    finally { setDeleting(false); }
  }

  return (
    <div className="min-h-full bg-gray-100">
      <div className="bg-[#1a3a5c] px-4 py-4 safe-top flex justify-between items-center">
        <div className="flex items-center gap-3">
          <button onClick={() => navigate(-1)} className="text-white p-1"><ArrowLeft size={22} /></button>
          <h1 className="text-xl font-bold text-white">Membership Types</h1>
        </div>
        <button onClick={openNew} className="flex items-center gap-1 bg-[#c8a951] text-[#1a3a5c] text-sm font-semibold px-3 py-1.5 rounded-xl">
          <Plus size={16} /> Add
        </button>
      </div>
      <div className="p-4 flex flex-col gap-3">
        {loading ? [1,2,3].map((i) => <div key={i} className="bg-white rounded-xl h-16 animate-pulse" />) :
         types.length === 0 ? <p className="text-center text-gray-400 mt-12">No membership types configured.</p> :
         types.map((t) => (
          <div key={t.id} className="bg-white rounded-xl p-4 shadow-sm">
            <div className="flex justify-between items-start">
              <div>
                <div className="flex items-center gap-2">
                  <p className="font-semibold text-gray-800">{t.name}</p>
                  {t.isDefault && (
                    <span className="text-xs bg-[#1a3a5c] text-white px-2 py-0.5 rounded-full">Default</span>
                  )}
                </div>
                {t.description && <p className="text-sm text-gray-500 mt-0.5">{t.description}</p>}
              </div>
              <div className="flex gap-2 shrink-0">
                <button onClick={() => openEdit(t)} className="p-1.5 rounded-lg border border-gray-200 text-gray-500"><Pencil size={15} /></button>
                <button onClick={() => { setDeleteTarget(t); setDeleteError(''); }} className="p-1.5 rounded-lg border border-red-200 text-red-500"><Trash2 size={15} /></button>
              </div>
            </div>
          </div>
        ))}
      </div>

      {showDialog && (
        <div className="fixed inset-0 z-[200] bg-white flex flex-col">
          <div className="bg-[#1a3a5c] px-4 py-4 safe-top flex items-center gap-3 shrink-0">
            <button onClick={() => setShowDialog(false)} className="text-white p-1"><ArrowLeft size={22} /></button>
            <h2 className="text-lg font-semibold text-white">{editingType ? 'Edit Membership Type' : 'New Membership Type'}</h2>
          </div>
          <div className="flex-1 overflow-y-auto px-6 py-6">
            <div className="mb-4">
              <label className="block text-sm text-gray-600 mb-1">Name *</label>
              <input type="text" placeholder="e.g. Family" value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                className="w-full border border-gray-300 rounded-xl px-3 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-[#1a3a5c]" />
            </div>
            <div className="mb-4">
              <label className="block text-sm text-gray-600 mb-1">Description</label>
              <input type="text" placeholder="e.g. Family membership" value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                className="w-full border border-gray-300 rounded-xl px-3 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-[#1a3a5c]" />
            </div>
            <div className="flex justify-between items-center py-3 border-t border-gray-100">
              <div>
                <p className="text-sm text-gray-700">Default membership type</p>
                {editingType?.isDefault && (
                  <p className="text-xs text-gray-400 mt-0.5">To change the default, make another type default instead.</p>
                )}
              </div>
              <button
                type="button"
                disabled={editingType?.isDefault === true}
                onClick={() => setForm({ ...form, isDefault: !form.isDefault })}
                className={`relative w-10 h-6 rounded-full transition-colors shrink-0 ${form.isDefault ? 'bg-[#1a3a5c]' : 'bg-gray-300'} ${editingType?.isDefault ? 'opacity-60' : ''}`}
              >
                <span className={`absolute top-0.5 w-5 h-5 bg-white rounded-full shadow transition-transform ${form.isDefault ? 'translate-x-4' : 'translate-x-0.5'}`} />
              </button>
            </div>
            {formError && <p className="text-red-600 text-sm mt-2">{formError}</p>}
          </div>
          <div className="shrink-0 px-6 py-4 border-t border-gray-200 flex gap-3 safe-bottom bg-white">
            <button onClick={() => setShowDialog(false)} className="flex-1 py-3 rounded-xl border border-gray-300 text-gray-600 text-sm font-medium">Cancel</button>
            <button onClick={handleSave} disabled={saving} className="flex-1 py-3 rounded-xl bg-[#1a3a5c] text-white text-sm font-semibold disabled:opacity-60">{saving ? 'Saving…' : 'Save'}</button>
          </div>
        </div>
      )}

      {deleteTarget && (
        <div className="fixed inset-0 z-[200] bg-white flex flex-col">
          <div className="bg-red-600 px-4 py-4 safe-top flex items-center gap-3 shrink-0">
            <button onClick={() => setDeleteTarget(null)} className="text-white p-1"><ArrowLeft size={22} /></button>
            <h2 className="text-lg font-semibold text-white">Delete Membership Type</h2>
          </div>
          <div className="flex-1 overflow-y-auto px-6 py-6">
            <p className="text-gray-600">Delete "<span className="font-semibold">{deleteTarget.name}</span>"?</p>
            <p className="text-sm text-gray-400 mt-1">This cannot be undone.</p>
            {deleteError && <p className="text-red-600 text-sm mt-3">{deleteError}</p>}
          </div>
          <div className="shrink-0 px-6 py-4 border-t border-gray-200 flex gap-3 safe-bottom bg-white">
            <button onClick={() => setDeleteTarget(null)} className="flex-1 py-3 rounded-xl border border-gray-300 text-gray-600 text-sm font-medium">Cancel</button>
            <button onClick={handleDelete} disabled={deleting} className="flex-1 py-3 rounded-xl bg-red-600 text-white text-sm font-semibold disabled:opacity-60">{deleting ? 'Deleting…' : 'Delete'}</button>
          </div>
        </div>
      )}
    </div>
  );
}
