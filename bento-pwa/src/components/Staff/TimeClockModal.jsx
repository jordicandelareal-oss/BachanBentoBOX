import React, { useState, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  Clock,
  LogIn,
  Coffee,
  Play,
  LogOut,
  Delete,
  CheckCircle2,
  AlertTriangle,
  Loader2,
  WifiOff,
  ArrowLeft,
} from 'lucide-react';
import { supabase } from '../../lib/supabaseClient';
import { useStaffSession } from '../../hooks/useStaffSession';
import { useLanguage } from '../../i18n/LanguageContext';
import {
  OFFLINE_KEYS,
  idbGet,
  idbSet,
  generateUUID,
  isNetworkError,
  verifyStaffPinOffline,
  enqueueOfflineOp,
} from '../../lib/offlineStore';

const KEYPAD = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'C', '0', 'DEL'];

const SHIFT_BADGE = {
  working: { label: 'En turno', bg: '#dcfce7', color: '#15803d', dot: '#22c55e' },
  on_break: { label: 'En pausa', bg: '#fef3c7', color: '#b45309', dot: '#f59e0b' },
  off_duty: { label: 'Fuera de turno', bg: '#f1f5f9', color: '#64748b', dot: '#94a3b8' },
};

const ACTIONS = [
  { id: 'clock_in', label: 'Fichar Entrada', icon: LogIn, color: '#15803d', bg: '#dcfce7' },
  { id: 'break_start', label: 'Iniciar Pausa', icon: Coffee, color: '#b45309', bg: '#fef3c7' },
  { id: 'break_end', label: 'Fin Pausa', icon: Play, color: '#0369a1', bg: '#e0f2fe' },
  { id: 'clock_out', label: 'Fichar Salida', icon: LogOut, color: '#b91c1c', bg: '#fee2e2' },
];

const fmtTimeShort = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
};

/**
 * Modal de Fichaje Horario (RD-ley 8/2019).
 * Permite a cualquier trabajador fichar Entrada / Pausa / Salida con su PIN de 4 dígitos
 * SIN cerrar ni alterar la sesión activa del TPV / caja de otro compañero.
 */
export default function TimeClockModal({ isOpen, onClose, initialStaffId = null }) {
  const { directory } = useStaffSession();
  const { t, isJa } = useLanguage();
  const getShiftBadgeLabel = (st) => {
    if (st === 'working') return t('timeclock.statusWorking');
    if (st === 'on_break') return t('timeclock.statusBreak');
    return t('timeclock.statusOff');
  };
  const getActionLabel = (id) => {
    if (id === 'clock_in') return t('timeclock.clockIn');
    if (id === 'break_start') return t('timeclock.breakStart');
    if (id === 'break_end') return t('timeclock.breakEnd');
    if (id === 'clock_out') return t('timeclock.clockOut');
    return id;
  };
  const [statuses, setStatuses] = useState({});
  const [loadingStatuses, setLoadingStatuses] = useState(false);
  const [selectedMember, setSelectedMember] = useState(null);
  const [eventType, setEventType] = useState('clock_in');
  const [notes, setNotes] = useState('');
  const [pin, setPin] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [successInfo, setSuccessInfo] = useState(null);

  const fetchStatuses = useCallback(async () => {
    setLoadingStatuses(true);
    try {
      const cached = await idbGet(OFFLINE_KEYS.STAFF_SHIFT_STATUSES, {});
      if (cached && typeof cached === 'object') setStatuses(cached);

      if (navigator.onLine) {
        const { data, error } = await supabase.rpc('get_staff_shift_statuses');
        if (!error && data && typeof data === 'object') {
          setStatuses(data);
          await idbSet(OFFLINE_KEYS.STAFF_SHIFT_STATUSES, data);
        }
      }
    } catch {
      // mantener caché local
    } finally {
      setLoadingStatuses(false);
    }
  }, []);

  const chooseDefaultEventFor = useCallback(
    (memberId, statusMap) => {
      const st = statusMap?.[memberId]?.shift_status || 'off_duty';
      if (st === 'off_duty') return 'clock_in';
      if (st === 'on_break') return 'break_end';
      return 'clock_out';
    },
    []
  );

  useEffect(() => {
    if (!isOpen) {
      setSelectedMember(null);
      return;
    }
    setErrorMsg('');
    setSuccessInfo(null);
    setPin('');
    setNotes('');
    if (initialStaffId && directory.length > 0) {
      const found = directory.find((m) => m.id === initialStaffId) || null;
      setSelectedMember(found);
      if (found) setEventType(chooseDefaultEventFor(found.id, statuses));
    } else {
      setSelectedMember(null);
    }
    fetchStatuses();
    // Solo al abrir/cerrar el modal o cambiar initialStaffId
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, initialStaffId]);

  const handleSelectMember = (member) => {
    setSelectedMember(member);
    setEventType(chooseDefaultEventFor(member.id, statuses));
    setPin('');
    setNotes('');
    setErrorMsg('');
    setSuccessInfo(null);
  };

  const submitTimeEvent = useCallback(
    async (member, code, evType) => {
      if (!member || code.length !== 4) return;
      setSubmitting(true);
      setErrorMsg('');
      const clientTxId = generateUUID();
      const nowIso = new Date().toISOString();

      const commitOffline = async () => {
        const check = await verifyStaffPinOffline(member.id, code);
        if (!check.ok) {
          setErrorMsg(check.error || 'PIN incorrecto (modo offline).');
          setPin('');
          return;
        }
        await enqueueOfflineOp({
          type: 'TIME_LOG',
          clientTxId,
          summary: `Fichaje ${member.name} · ${evType}`,
          payload: {
            p_staff_id: member.id,
            p_pin: code,
            p_event_type: evType,
            p_notes: notes.trim() || null,
            p_client_tx_id: clientTxId,
            p_recorded_at: nowIso,
          },
        });
        const nextStatus =
          evType === 'clock_in' || evType === 'break_end'
            ? 'working'
            : evType === 'break_start'
              ? 'on_break'
              : 'off_duty';
        const nextMap = {
          ...statuses,
          [member.id]: {
            staff_id: member.id,
            staff_name: member.name,
            last_event: evType,
            last_at: nowIso,
            shift_status: nextStatus,
          },
        };
        setStatuses(nextMap);
        await idbSet(OFFLINE_KEYS.STAFF_SHIFT_STATUSES, nextMap);
        setSuccessInfo({
          staffName: member.name,
          eventLabel: getActionLabel(evType),
          time: fmtTimeShort(nowIso),
          offline: true,
        });
        setPin('');
      };

      try {
        if (!navigator.onLine) {
          await commitOffline();
          return;
        }

        const { data, error } = await supabase.rpc('record_staff_time_event', {
          p_staff_id: member.id,
          p_pin: code,
          p_event_type: evType,
          p_notes: notes.trim() || null,
          p_client_tx_id: clientTxId,
          p_recorded_at: nowIso,
        });

        if (error) {
          if (isNetworkError(error)) {
            await commitOffline();
            return;
          }
          throw error;
        }

        if (!data?.ok) {
          setErrorMsg(data?.error || 'No se pudo registrar el fichaje.');
          setPin('');
          return;
        }

        await fetchStatuses();
        setSuccessInfo({
          staffName: data.staff_name || member.name,
          eventLabel: getActionLabel(evType),
          time: fmtTimeShort(data.log?.recorded_at || nowIso),
          offline: false,
        });
        setPin('');
      } catch (err) {
        if (isNetworkError(err)) {
          await commitOffline();
        } else {
          setErrorMsg(err?.message || 'Error registrando fichaje.');
          setPin('');
        }
      } finally {
        setSubmitting(false);
      }
    },
    [notes, statuses, fetchStatuses]
  );

  const handleDigit = useCallback(
    (d) => {
      if (submitting || !selectedMember || successInfo) return;
      setErrorMsg('');
      setPin((prev) => {
        if (prev.length >= 4) return prev;
        const next = prev + d;
        if (next.length === 4) {
          setTimeout(() => submitTimeEvent(selectedMember, next, eventType), 60);
        }
        return next;
      });
    },
    [submitting, selectedMember, successInfo, submitTimeEvent, eventType]
  );

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e) => {
      if (e.key === 'Escape') {
        onClose?.();
        return;
      }
      const tag = e.target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (selectedMember && !successInfo) {
        if (e.key >= '0' && e.key <= '9') handleDigit(e.key);
        else if (e.key === 'Backspace') setPin((p) => p.slice(0, -1));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose, selectedMember, successInfo, handleDigit]);

  if (!isOpen) return null;

  const currentMemberStatus = selectedMember
    ? statuses[selectedMember.id]?.shift_status || 'off_duty'
    : 'off_duty';

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Fichaje de Jornada RD-ley 8/2019"
      onClick={onClose}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 12000,
        background: 'rgba(8, 12, 22, 0.82)',
        backdropFilter: 'blur(6px)',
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
          maxWidth: '560px',
          maxHeight: '92dvh',
          overflowY: 'auto',
          background: '#ffffff',
          borderRadius: '22px',
          boxShadow: '0 25px 60px rgba(0,0,0,0.45)',
          overflow: 'hidden',
        }}
      >
        {/* Cabecera */}
        <header
          style={{
            background: '#0f172a',
            color: '#fff',
            padding: '16px 20px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <Clock size={20} color="#f5e6c8" />
            <div>
              <h3 style={{ margin: 0, fontSize: '1rem', fontWeight: 900, color: '#f5e6c8' }}>
                {t('timeclock.title')}
              </h3>
              <p style={{ margin: '2px 0 0', fontSize: '0.74rem', color: '#94a3b8' }}>
                {t('timeclock.subtitle')}
              </p>
            </div>
          </div>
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
        </header>

        <div style={{ padding: '18px 20px 22px', maxHeight: '78dvh', overflowY: 'auto' }}>
          {successInfo ? (
            <div style={{ textAlign: 'center', padding: '20px 8px' }}>
              <div
                style={{
                  display: 'inline-flex',
                  padding: '14px',
                  borderRadius: '50%',
                  background: '#dcfce7',
                  color: '#15803d',
                  marginBottom: '12px',
                }}
              >
                <CheckCircle2 size={38} />
              </div>
              <h4 style={{ margin: '0 0 6px', fontSize: '1.15rem', fontWeight: 900, color: '#0f172a' }}>
                {isJa ? `${successInfo.eventLabel} を記録しました` : `${successInfo.eventLabel} registrada`}
              </h4>
              <p style={{ margin: '0 0 12px', color: '#475569', fontSize: '0.92rem' }}>
                <strong>{successInfo.staffName}</strong> · {successInfo.time}
              </p>
              {successInfo.offline && (
                <div
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    background: '#fef3c7',
                    color: '#92400e',
                    padding: '6px 12px',
                    borderRadius: '999px',
                    fontSize: '0.78rem',
                    fontWeight: 700,
                    marginBottom: '14px',
                  }}
                >
                  <WifiOff size={14} /> Guardado en cola offline (se sincronizará al volver red)
                </div>
              )}
              <div style={{ display: 'flex', gap: '10px', justifyContent: 'center', marginTop: '10px' }}>
                <button
                  type="button"
                  onClick={() => {
                    setSuccessInfo(null);
                    setSelectedMember(null);
                  }}
                  style={{
                    padding: '10px 16px',
                    borderRadius: '10px',
                    border: '1px solid #cbd5e1',
                    background: '#f8fafc',
                    color: '#0f172a',
                    fontWeight: 800,
                    cursor: 'pointer',
                  }}
                >
                  {isJa ? '別のスタッフを打刻' : 'Fichar otro operario'}
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  style={{
                    padding: '10px 20px',
                    borderRadius: '10px',
                    border: 'none',
                    background: '#0f172a',
                    color: '#f5e6c8',
                    fontWeight: 900,
                    cursor: 'pointer',
                  }}
                >
                  {t('common.accept')}
                </button>
              </div>
            </div>
          ) : !selectedMember ? (
            <>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
                <strong style={{ fontSize: '0.88rem', color: '#0f172a' }}>{t('timeclock.selectStaff')}</strong>
                {loadingStatuses && <Loader2 size={15} className="animate-spin" color="#64748b" />}
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: '10px' }}>
                {directory.map((m) => {
                  const st = statuses[m.id]?.shift_status || 'off_duty';
                  const badge = SHIFT_BADGE[st] || SHIFT_BADGE.off_duty;
                  const lastTime = fmtTimeShort(statuses[m.id]?.last_at);
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => handleSelectMember(m)}
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        gap: '6px',
                        padding: '14px 10px',
                        borderRadius: '14px',
                        border: '1.5px solid #e2e8f0',
                        background: '#f8fafc',
                        cursor: 'pointer',
                        textAlign: 'center',
                      }}
                    >
                      <span
                        style={{
                          width: '44px',
                          height: '44px',
                          borderRadius: '12px',
                          background: m.avatar_color || '#0f172a',
                          color: '#fff',
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          fontSize: '1.3rem',
                          overflow: 'hidden',
                        }}
                      >
                        {m.avatar_url ? (
                          <img src={m.avatar_url} alt={m.name} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                        ) : (
                          m.avatar_emoji || m.name?.slice(0, 2).toUpperCase()
                        )}
                      </span>
                      <span style={{ fontWeight: 800, fontSize: '0.88rem', color: '#0f172a' }}>{m.name}</span>
                      <span
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '5px',
                          padding: '3px 8px',
                          borderRadius: '999px',
                          background: badge.bg,
                          color: badge.color,
                          fontSize: '0.7rem',
                          fontWeight: 800,
                        }}
                      >
                        <span style={{ width: '7px', height: '7px', borderRadius: '50%', background: badge.dot }} />
                        {badge.label}
                        {lastTime ? ` · ${lastTime}` : ''}
                      </span>
                    </button>
                  );
                })}
              </div>
            </>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedMember(null);
                    setPin('');
                    setErrorMsg('');
                  }}
                  style={{
                    background: '#f1f5f9',
                    border: 'none',
                    borderRadius: '8px',
                    padding: '6px 10px',
                    fontSize: '0.78rem',
                    fontWeight: 700,
                    color: '#334155',
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '4px',
                  }}
                >
                  <ArrowLeft size={14} /> {t('lock.changeProfile')}
                </button>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <strong style={{ color: '#0f172a', fontSize: '0.95rem' }}>{selectedMember.name}</strong>
                  <span
                    style={{
                      padding: '3px 9px',
                      borderRadius: '999px',
                      fontSize: '0.72rem',
                      fontWeight: 800,
                      background: SHIFT_BADGE[currentMemberStatus].bg,
                      color: SHIFT_BADGE[currentMemberStatus].color,
                    }}
                  >
                    {getShiftBadgeLabel(currentMemberStatus)}
                  </span>
                </div>
              </div>

              {/* Selector de acción de fichaje */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '8px' }}>
                {ACTIONS.map((a) => {
                  const IconComp = a.icon;
                  const active = eventType === a.id;
                  const disabledAction =
                    (a.id === 'clock_in' && currentMemberStatus !== 'off_duty') ||
                    (a.id === 'break_start' && currentMemberStatus !== 'working') ||
                    (a.id === 'break_end' && currentMemberStatus !== 'on_break') ||
                    (a.id === 'clock_out' && currentMemberStatus === 'off_duty');

                  return (
                    <button
                      key={a.id}
                      type="button"
                      disabled={disabledAction}
                      onClick={() => {
                        setEventType(a.id);
                        setErrorMsg('');
                      }}
                      style={{
                        padding: '10px 12px',
                        borderRadius: '12px',
                        border: active ? `2px solid ${a.color}` : '1.5px solid #e2e8f0',
                        background: active ? a.bg : '#ffffff',
                        color: disabledAction ? '#94a3b8' : active ? a.color : '#334155',
                        fontWeight: 800,
                        fontSize: '0.82rem',
                        cursor: disabledAction ? 'not-allowed' : 'pointer',
                        opacity: disabledAction ? 0.48 : 1,
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '7px',
                      }}
                    >
                      <IconComp size={15} />
                      <span>{getActionLabel(a.id)}</span>
                    </button>
                  );
                })}
              </div>

              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder={t('timeclock.optionalNotes')}
                style={{
                  width: '100%',
                  padding: '9px 12px',
                  borderRadius: '10px',
                  border: '1px solid #cbd5e1',
                  fontSize: '0.84rem',
                  boxSizing: 'border-box',
                }}
              />

              {/* Indicador 4 dígitos de PIN */}
              <div style={{ textAlign: 'center' }}>
                <div style={{ fontSize: '0.76rem', fontWeight: 700, color: '#64748b', marginBottom: '8px' }}>
                  {t('timeclock.enterPin')}
                </div>
                <div style={{ display: 'flex', justifyContent: 'center', gap: '14px', marginBottom: '8px' }}>
                  {[0, 1, 2, 3].map((i) => (
                    <span
                      key={i}
                      style={{
                        width: '16px',
                        height: '16px',
                        borderRadius: '50%',
                        border: '2px solid #0f172a',
                        background: i < pin.length ? '#0f172a' : 'transparent',
                        transition: 'all 0.12s',
                      }}
                    />
                  ))}
                </div>
                {errorMsg && (
                  <div
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px',
                      color: '#b91c1c',
                      background: '#fef2f2',
                      border: '1px solid #fecaca',
                      borderRadius: '8px',
                      padding: '6px 10px',
                      fontSize: '0.8rem',
                      fontWeight: 700,
                      marginBottom: '6px',
                    }}
                  >
                    <AlertTriangle size={14} /> {errorMsg}
                  </div>
                )}
              </div>

              {/* Teclado táctil */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '8px', maxWidth: '280px', margin: '0 auto', width: '100%' }}>
                {KEYPAD.map((key) => (
                  <button
                    key={key}
                    type="button"
                    disabled={submitting}
                    onClick={() => {
                      if (key === 'C') setPin('');
                      else if (key === 'DEL') setPin((p) => p.slice(0, -1));
                      else handleDigit(key);
                    }}
                    style={{
                      height: '50px',
                      borderRadius: '12px',
                      border: '1px solid #cbd5e1',
                      background: key === 'C' || key === 'DEL' ? '#f1f5f9' : '#ffffff',
                      color: '#0f172a',
                      fontSize: key === 'C' ? '0.85rem' : '1.2rem',
                      fontWeight: 900,
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    {key === 'DEL' ? <Delete size={18} /> : key}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
