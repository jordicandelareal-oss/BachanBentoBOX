import React, { useState, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { useLanguage } from '../../i18n/LanguageContext';
import {
  X,
  Calendar,
  Plus,
  Users,
  Clock,
  Phone,
  ShieldAlert,
  CheckCircle2,
  XCircle,
  UserX,
  Utensils,
  Loader2,
} from 'lucide-react';
import { ALLERGENS, ALLERGEN_MAP } from '../../lib/allergens';

const toLocalDay = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const fmtTime = (iso) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '--:--';
  return d.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
};

const STATUS_META = {
  confirmed: { label: 'Confirmada', bg: '#fef3c7', color: '#92400e' },
  seated: { label: 'Sentada', bg: '#dcfce7', color: '#15803d' },
  completed: { label: 'Completada', bg: '#e0f2fe', color: '#0369a1' },
  no_show: { label: 'No-Show', bg: '#fee2e2', color: '#b91c1c' },
  cancelled: { label: 'Cancelada', bg: '#f1f5f9', color: '#64748b' },
};

const TIME_PRESETS = ['13:00', '13:30', '14:00', '14:30', '15:00', '20:00', '20:30', '21:00', '21:30', '22:00'];

export default function ReservationsModal({
  isOpen,
  onClose,
  reservations = [],
  tables = [],
  activeStaff = null,
  onCreateReservation,
  onUpdateStatus,
  onSeatReservation, // (reservation, tableObj) => void
}) {
  const { t, isJa } = useLanguage();
  const todayStr = toLocalDay(new Date());
  const tomorrowDate = new Date();
  tomorrowDate.setDate(tomorrowDate.getDate() + 1);
  const tomorrowStr = toLocalDay(tomorrowDate);

  const [selectedDate, setSelectedDate] = useState(todayStr);
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const [form, setForm] = useState({
    customer_name: '',
    customer_phone: '',
    diners_count: 2,
    date: todayStr,
    time: '20:30',
    table_ref_id: '',
    allergies: [],
    notes: '',
  });

  const tablesById = useMemo(() => {
    const map = new Map();
    for (const t of tables) map.set(t.id, t);
    return map;
  }, [tables]);

  const filteredReservations = useMemo(() => {
    return (reservations || [])
      .filter((r) => toLocalDay(new Date(r.reserved_at)) === selectedDate)
      .sort((a, b) => new Date(a.reserved_at).getTime() - new Date(b.reserved_at).getTime());
  }, [reservations, selectedDate]);

  const stats = useMemo(() => {
    const active = filteredReservations.filter((r) => r.status === 'confirmed' || r.status === 'seated');
    return {
      count: active.length,
      pax: active.reduce((s, r) => s + Number(r.diners_count || 0), 0),
    };
  }, [filteredReservations]);

  if (!isOpen) return null;

  const toggleAllergy = (id) => {
    setForm((prev) => ({
      ...prev,
      allergies: prev.allergies.includes(id)
        ? prev.allergies.filter((a) => a !== id)
        : [...prev.allergies, id],
    }));
  };

  const handleCreate = async (e) => {
    e.preventDefault();
    setErrorMsg('');
    if (!form.customer_name.trim()) {
      setErrorMsg('Indica el nombre de la reserva.');
      return;
    }
    const [y, m, d] = form.date.split('-').map(Number);
    const [hh, mm] = form.time.split(':').map(Number);
    const reservedAt = new Date(y, (m || 1) - 1, d || 1, hh || 20, mm || 0, 0);

    setSaving(true);
    try {
      const res = await onCreateReservation({
        customer_name: form.customer_name.trim(),
        customer_phone: form.customer_phone.trim() || null,
        diners_count: Math.max(1, Number(form.diners_count) || 2),
        reserved_at: reservedAt.toISOString(),
        duration_minutes: 90,
        table_ref_id: form.table_ref_id || null,
        allergies: form.allergies,
        notes: form.notes.trim() || null,
        status: 'confirmed',
        created_by_staff_name: activeStaff?.name || null,
      });
      if (!res?.success) {
        setErrorMsg(res?.error || 'No se pudo guardar la reserva.');
        return;
      }
      setSelectedDate(form.date);
      setShowCreateForm(false);
      setForm({
        customer_name: '',
        customer_phone: '',
        diners_count: 2,
        date: form.date,
        time: '20:30',
        table_ref_id: '',
        allergies: [],
        notes: '',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleSeat = async (resv) => {
    await onUpdateStatus(resv.id, 'seated');
    const tbl = resv.table_ref_id ? tablesById.get(resv.table_ref_id) || null : null;
    onSeatReservation?.(resv, tbl);
    onClose?.();
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Agenda de Reservas"
      onClick={onClose}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 11500,
        background: 'rgba(15, 23, 42, 0.72)',
        backdropFilter: 'blur(4px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '16px',
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: '100%',
          maxWidth: '720px',
          maxHeight: '92dvh',
          display: 'flex',
          flexDirection: 'column',
          background: '#ffffff',
          borderRadius: '20px',
          overflow: 'hidden',
          boxShadow: '0 25px 60px rgba(0,0,0,0.38)',
        }}
      >
        <header
          style={{
            background: '#0f172a',
            color: '#fff',
            padding: '16px 20px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '10px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <Calendar size={20} color="#f5e6c8" />
            <div>
              <h2 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 900, color: '#f5e6c8' }}>
                {t('reservations.title')}
              </h2>
              <p style={{ margin: '2px 0 0', fontSize: '0.75rem', color: '#94a3b8' }}>
                {isJa
                  ? `${stats.count}件の予約 · 合計${stats.pax}名 (${selectedDate})`
                  : `${stats.count} reserva(s) activas · ${stats.pax} comensales el ${selectedDate}`}
              </p>
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <button
              type="button"
              onClick={() => {
                setForm((p) => ({ ...p, date: selectedDate }));
                setShowCreateForm((v) => !v);
                setErrorMsg('');
              }}
              style={{
                padding: '8px 13px',
                borderRadius: '10px',
                border: 'none',
                background: '#f5e6c8',
                color: '#0f172a',
                fontWeight: 900,
                fontSize: '0.8rem',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
              }}
            >
              <Plus size={15} /> {showCreateForm ? 'Cerrar alta' : 'Nueva Reserva'}
            </button>
            <button
              type="button"
              onClick={onClose}
              style={{
                background: 'rgba(255,255,255,0.1)',
                border: 'none',
                color: '#fff',
                width: '34px',
                height: '34px',
                borderRadius: '10px',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <X size={18} />
            </button>
          </div>
        </header>

        {/* Barra de selector de día */}
        <div
          style={{
            padding: '12px 20px',
            background: '#f8fafc',
            borderBottom: '1px solid #e2e8f0',
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            flexWrap: 'wrap',
          }}
        >
          {[
            { label: 'Hoy', val: todayStr },
            { label: 'Mañana', val: tomorrowStr },
          ].map((btn) => (
            <button
              key={btn.val}
              type="button"
              onClick={() => setSelectedDate(btn.val)}
              style={{
                padding: '7px 14px',
                borderRadius: '999px',
                border: selectedDate === btn.val ? '1.5px solid #0f172a' : '1.5px solid #cbd5e1',
                background: selectedDate === btn.val ? '#0f172a' : '#ffffff',
                color: selectedDate === btn.val ? '#f5e6c8' : '#334155',
                fontWeight: 800,
                fontSize: '0.8rem',
                cursor: 'pointer',
              }}
            >
              {btn.label}
            </button>
          ))}
          <input
            type="date"
            value={selectedDate}
            onChange={(e) => setSelectedDate(e.target.value)}
            style={{
              padding: '6px 10px',
              borderRadius: '10px',
              border: '1.5px solid #cbd5e1',
              fontSize: '0.82rem',
              fontWeight: 700,
              color: '#0f172a',
            }}
          />
        </div>

        <div style={{ padding: '16px 20px 22px', overflowY: 'auto', flex: 1 }}>
          {/* Formulario de nueva reserva */}
          {showCreateForm && (
            <form
              onSubmit={handleCreate}
              style={{
                background: '#f8fafc',
                border: '1.5px solid #cbd5e1',
                borderRadius: '14px',
                padding: '14px',
                marginBottom: '16px',
                display: 'flex',
                flexDirection: 'column',
                gap: '10px',
              }}
            >
              <strong style={{ fontSize: '0.88rem', color: '#0f172a' }}>Registrar nueva reserva</strong>
              {errorMsg && (
                <div style={{ color: '#b91c1c', fontSize: '0.8rem', fontWeight: 700 }}>{errorMsg}</div>
              )}

              <div style={{ display: 'grid', gridTemplateColumns: '1.4fr 1fr 0.7fr', gap: '8px' }}>
                <input
                  type="text"
                  required
                  placeholder="Nombre cliente *"
                  value={form.customer_name}
                  onChange={(e) => setForm({ ...form, customer_name: e.target.value })}
                  style={{ padding: '9px 10px', borderRadius: '10px', border: '1px solid #cbd5e1', fontSize: '0.86rem' }}
                />
                <input
                  type="tel"
                  placeholder="Teléfono"
                  value={form.customer_phone}
                  onChange={(e) => setForm({ ...form, customer_phone: e.target.value })}
                  style={{ padding: '9px 10px', borderRadius: '10px', border: '1px solid #cbd5e1', fontSize: '0.86rem' }}
                />
                <input
                  type="number"
                  min="1"
                  max="30"
                  required
                  value={form.diners_count}
                  onChange={(e) => setForm({ ...form, diners_count: e.target.value })}
                  title="Nº Comensales"
                  style={{ padding: '9px 10px', borderRadius: '10px', border: '1px solid #cbd5e1', fontSize: '0.86rem', fontWeight: 800 }}
                />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 0.9fr 1.2fr', gap: '8px' }}>
                <input
                  type="date"
                  required
                  value={form.date}
                  onChange={(e) => setForm({ ...form, date: e.target.value })}
                  style={{ padding: '9px 10px', borderRadius: '10px', border: '1px solid #cbd5e1', fontSize: '0.84rem' }}
                />
                <input
                  type="time"
                  required
                  value={form.time}
                  onChange={(e) => setForm({ ...form, time: e.target.value })}
                  style={{ padding: '9px 10px', borderRadius: '10px', border: '1px solid #cbd5e1', fontSize: '0.84rem', fontWeight: 800 }}
                />
                <select
                  value={form.table_ref_id}
                  onChange={(e) => setForm({ ...form, table_ref_id: e.target.value })}
                  style={{ padding: '9px 10px', borderRadius: '10px', border: '1px solid #cbd5e1', fontSize: '0.84rem', fontWeight: 700 }}
                >
                  <option value="">Mesa sin asignar</option>
                  {tables.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.code} · {t.label} ({t.seats} pl.)
                    </option>
                  ))}
                </select>
              </div>

              <div style={{ display: 'flex', gap: '5px', flexWrap: 'wrap' }}>
                {TIME_PRESETS.map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setForm({ ...form, time: t })}
                    style={{
                      padding: '3px 8px',
                      borderRadius: '999px',
                      border: form.time === t ? '1px solid #0f172a' : '1px solid #cbd5e1',
                      background: form.time === t ? '#0f172a' : '#fff',
                      color: form.time === t ? '#f5e6c8' : '#475569',
                      fontSize: '0.72rem',
                      fontWeight: 800,
                      cursor: 'pointer',
                    }}
                  >
                    {t}
                  </button>
                ))}
              </div>

              <div>
                <div style={{ fontSize: '0.72rem', fontWeight: 800, color: '#64748b', marginBottom: '4px', display: 'flex', alignItems: 'center', gap: '4px' }}>
                  <ShieldAlert size={12} color="#d97706" /> Alergias declaradas (se cargan al sentar la mesa):
                </div>
                <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
                  {ALLERGENS.map((al) => {
                    const sel = form.allergies.includes(al.id);
                    return (
                      <button
                        key={al.id}
                        type="button"
                        onClick={() => toggleAllergy(al.id)}
                        style={{
                          padding: '3px 8px',
                          borderRadius: '999px',
                          border: sel ? '1px solid #dc2626' : '1px solid #cbd5e1',
                          background: sel ? '#dc2626' : '#fff',
                          color: sel ? '#fff' : '#475569',
                          fontSize: '0.7rem',
                          fontWeight: 700,
                          cursor: 'pointer',
                        }}
                      >
                        {al.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <input
                type="text"
                placeholder="Notas (ej. trona bebé, cumpleaños, terraza si no hace viento)..."
                value={form.notes}
                onChange={(e) => setForm({ ...form, notes: e.target.value })}
                style={{ padding: '9px 10px', borderRadius: '10px', border: '1px solid #cbd5e1', fontSize: '0.84rem' }}
              />

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
                <button
                  type="button"
                  onClick={() => setShowCreateForm(false)}
                  style={{ padding: '8px 14px', borderRadius: '10px', border: '1px solid #cbd5e1', background: '#fff', color: '#475569', fontWeight: 700, cursor: 'pointer' }}
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  style={{ padding: '8px 16px', borderRadius: '10px', border: 'none', background: '#0f172a', color: '#f5e6c8', fontWeight: 900, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '6px' }}
                >
                  {saving ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />}
                  <span>Guardar Reserva</span>
                </button>
              </div>
            </form>
          )}

          {/* Listado de reservas del día */}
          {filteredReservations.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '36px 16px', color: '#64748b' }}>
              <Calendar size={34} style={{ opacity: 0.4, marginBottom: '8px' }} />
              <div style={{ fontWeight: 700 }}>Sin reservas registradas para {selectedDate}</div>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              {filteredReservations.map((r) => {
                const st = STATUS_META[r.status] || STATUS_META.confirmed;
                const tbl = r.table_ref_id ? tablesById.get(r.table_ref_id) : null;
                const allergyLabels = (Array.isArray(r.allergies) ? r.allergies : [])
                  .map((a) => ALLERGEN_MAP[String(a).toLowerCase()]?.label || a)
                  .filter(Boolean);

                return (
                  <div
                    key={r.id}
                    style={{
                      border: '1.5px solid #e2e8f0',
                      borderRadius: '14px',
                      padding: '12px 14px',
                      background: r.status === 'cancelled' || r.status === 'no_show' ? '#f8fafc' : '#ffffff',
                      opacity: r.status === 'cancelled' || r.status === 'no_show' ? 0.65 : 1,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '8px',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                        <span style={{ fontWeight: 900, fontSize: '0.96rem', color: '#0f172a', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                          <Clock size={14} color="#0284c7" /> {fmtTime(r.reserved_at)}
                        </span>
                        <strong style={{ fontSize: '0.94rem', color: '#0f172a' }}>{r.customer_name}</strong>
                        <span style={{ fontSize: '0.78rem', fontWeight: 800, color: '#334155', background: '#f1f5f9', padding: '2px 8px', borderRadius: '999px', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                          <Users size={12} /> {r.diners_count} pax
                        </span>
                        <span style={{ fontSize: '0.76rem', fontWeight: 800, color: tbl ? '#065f46' : '#64748b', background: tbl ? '#ecfdf5' : '#f1f5f9', padding: '2px 8px', borderRadius: '999px' }}>
                          {tbl ? `${tbl.code} · ${tbl.label}` : 'Sin mesa'}
                        </span>
                        <span style={{ fontSize: '0.72rem', fontWeight: 800, background: st.bg, color: st.color, padding: '2px 8px', borderRadius: '999px' }}>
                          {st.label}
                        </span>
                      </div>

                      {r.customer_phone && (
                        <a
                          href={`tel:${r.customer_phone}`}
                          style={{ fontSize: '0.78rem', fontWeight: 700, color: '#0369a1', textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                        >
                          <Phone size={12} /> {r.customer_phone}
                        </a>
                      )}
                    </div>

                    {(allergyLabels.length > 0 || r.notes) && (
                      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', fontSize: '0.78rem' }}>
                        {allergyLabels.length > 0 && (
                          <span style={{ background: '#fef2f2', border: '1px solid #fecaca', color: '#991b1b', fontWeight: 800, padding: '2px 8px', borderRadius: '8px' }}>
                            ⚠️ Alergias: {allergyLabels.join(', ')}
                          </span>
                        )}
                        {r.notes && <span style={{ color: '#475569' }}>📝 {r.notes}</span>}
                      </div>
                    )}

                    <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                      {r.status === 'confirmed' && (
                        <>
                          <button
                            type="button"
                            onClick={() => handleSeat(r)}
                            style={{
                              padding: '7px 12px',
                              borderRadius: '10px',
                              border: 'none',
                              background: '#059669',
                              color: '#fff',
                              fontWeight: 900,
                              fontSize: '0.78rem',
                              cursor: 'pointer',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '5px',
                            }}
                          >
                            <Utensils size={13} /> Sentar Mesa
                          </button>
                          <button
                            type="button"
                            onClick={() => onUpdateStatus(r.id, 'no_show')}
                            style={{ padding: '6px 10px', borderRadius: '9px', border: '1px solid #fecaca', background: '#fff', color: '#b91c1c', fontWeight: 700, fontSize: '0.75rem', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                          >
                            <UserX size={13} /> No-Show
                          </button>
                          <button
                            type="button"
                            onClick={() => onUpdateStatus(r.id, 'cancelled')}
                            style={{ padding: '6px 10px', borderRadius: '9px', border: '1px solid #cbd5e1', background: '#fff', color: '#475569', fontWeight: 700, fontSize: '0.75rem', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                          >
                            <XCircle size={13} /> Cancelar
                          </button>
                        </>
                      )}
                      {(r.status === 'cancelled' || r.status === 'no_show') && (
                        <button
                          type="button"
                          onClick={() => onUpdateStatus(r.id, 'confirmed')}
                          style={{ padding: '6px 10px', borderRadius: '9px', border: '1px solid #cbd5e1', background: '#fff', color: '#0f172a', fontWeight: 700, fontSize: '0.75rem', cursor: 'pointer' }}
                        >
                          Reactivar reserva
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
