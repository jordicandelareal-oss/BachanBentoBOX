import React, { useState, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, Delete, Lock, Loader2, X, LogOut } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useStaffSession } from '../../hooks/useStaffSession';
import { useAppSettings } from '../../hooks/useAppSettings';
import './StaffLockScreen.css';

const KEYPAD_KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'CLEAR', '0', 'BACK'];

export default function StaffLockScreen({ isModal = false, onClose }) {
  const navigate = useNavigate();
  const { businessConfig } = useAppSettings();
  const {
    directory,
    activeStaff,
    loadingDirectory,
    verifyAndSelectStaff,
    lockScreen,
  } = useStaffSession();

  const [selectedMember, setSelectedMember] = useState(null);
  const [pin, setPin] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [shake, setShake] = useState(false);

  const submitPin = useCallback(
    async (member, code) => {
      if (!member || code.length !== 4) return;
      setSubmitting(true);
      setErrorMsg('');
      const res = await verifyAndSelectStaff(member.id, code);
      setSubmitting(false);

      if (res.ok) {
        setPin('');
        setSelectedMember(null);
        if (res.landingRoute) {
          navigate(res.landingRoute, { replace: true });
        }
        onClose?.();
      } else {
        setErrorMsg(res.error || 'PIN incorrecto');
        setPin('');
        setShake(true);
        setTimeout(() => setShake(false), 380);
      }
    },
    [verifyAndSelectStaff, navigate, onClose]
  );

  const handleDigit = useCallback(
    (digit) => {
      if (submitting || !selectedMember) return;
      setErrorMsg('');
      setPin((prev) => {
        if (prev.length >= 4) return prev;
        const next = prev + digit;
        if (next.length === 4) {
          setTimeout(() => submitPin(selectedMember, next), 60);
        }
        return next;
      });
    },
    [submitting, selectedMember, submitPin]
  );

  const handleBackspace = useCallback(() => {
    if (submitting) return;
    setErrorMsg('');
    setPin((prev) => prev.slice(0, -1));
  }, [submitting]);

  const handleClear = useCallback(() => {
    if (submitting) return;
    setErrorMsg('');
    setPin('');
  }, [submitting]);

  // Soporte de teclado físico (PC / teclado Bluetooth en iPad)
  useEffect(() => {
    if (!selectedMember) return;
    const onKeyDown = (e) => {
      if (e.key >= '0' && e.key <= '9') {
        e.preventDefault();
        handleDigit(e.key);
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        handleBackspace();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        setSelectedMember(null);
        setPin('');
        setErrorMsg('');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedMember, handleDigit, handleBackspace]);

  const content = (
    <div className="sls-overlay" role="dialog" aria-modal="true" aria-label="Selector de operario">
      <div className="sls-card">
        <div className="sls-top">
          <div className="sls-brand">
            <img src="/logo-bachan.png" alt="BaChan" className="sls-brand-logo" />
            <div>
              <h2 className="sls-title">{businessConfig?.brandName || 'BaChan BentoBox'}</h2>
              <p className="sls-subtitle">
                {selectedMember
                  ? `Introduce tu PIN de 4 dígitos`
                  : 'Selecciona tu perfil de operario para continuar'}
              </p>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            {isModal && activeStaff && (
              <>
                <button
                  type="button"
                  className="sls-close-btn"
                  onClick={() => {
                    lockScreen();
                    setSelectedMember(null);
                    setPin('');
                  }}
                  title="Bloquear pantalla hasta introducir PIN"
                >
                  <LogOut size={15} />
                  <span>Bloquear</span>
                </button>
                <button type="button" className="sls-close-btn" onClick={onClose} aria-label="Cerrar">
                  <X size={16} />
                </button>
              </>
            )}
          </div>
        </div>

        {loadingDirectory && directory.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '48px 16px', color: '#cbd5e1' }}>
            <Loader2 size={28} className="animate-spin" style={{ margin: '0 auto 12px' }} />
            <p style={{ margin: 0, fontWeight: 700 }}>Cargando operarios...</p>
          </div>
        ) : !selectedMember ? (
          <div className="sls-avatar-grid">
            {directory.map((member) => {
              const isCurrent = activeStaff?.id === member.id;
              return (
                <button
                  key={member.id}
                  type="button"
                  className={`sls-avatar-btn ${isCurrent ? 'is-current' : ''}`}
                  onClick={() => {
                    setSelectedMember(member);
                    setPin('');
                    setErrorMsg('');
                  }}
                >
                  <div
                    className="sls-avatar-circle"
                    style={{ background: member.avatar_color || '#0c1c2e' }}
                  >
                    <span>{member.avatar_emoji || '👤'}</span>
                  </div>
                  <span className="sls-avatar-name">{member.name}</span>
                  <span className="sls-avatar-role">{member.role_label}</span>
                </button>
              );
            })}
          </div>
        ) : (
          <div className="sls-pin-wrap">
            <button
              type="button"
              className="sls-back-link"
              onClick={() => {
                setSelectedMember(null);
                setPin('');
                setErrorMsg('');
              }}
            >
              <ArrowLeft size={15} />
              <span>Cambiar avatar</span>
            </button>

            <div className="sls-selected-user">
              <div
                className="sls-avatar-circle"
                style={{ background: selectedMember.avatar_color || '#0c1c2e' }}
              >
                <span>{selectedMember.avatar_emoji || '👤'}</span>
              </div>
              <span className="sls-avatar-name" style={{ fontSize: '1.1rem' }}>
                {selectedMember.name}
              </span>
              <span className="sls-avatar-role">{selectedMember.role_label}</span>
            </div>

            <div className={`sls-dots ${shake ? 'is-shake' : ''}`} aria-label="PIN ingresado">
              {[0, 1, 2, 3].map((idx) => (
                <span key={idx} className={`sls-dot ${pin.length > idx ? 'is-filled' : ''}`} />
              ))}
            </div>

            <div className="sls-error" role="alert">
              {submitting ? (
                <span style={{ color: '#93c5fd', display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                  <Loader2 size={14} className="animate-spin" /> Validando PIN...
                </span>
              ) : (
                errorMsg
              )}
            </div>

            <div className="sls-keypad">
              {KEYPAD_KEYS.map((k) => {
                if (k === 'CLEAR') {
                  return (
                    <button
                      key={k}
                      type="button"
                      className="sls-key is-muted"
                      onClick={handleClear}
                      disabled={submitting || pin.length === 0}
                    >
                      Borrar
                    </button>
                  );
                }
                if (k === 'BACK') {
                  return (
                    <button
                      key={k}
                      type="button"
                      className="sls-key is-muted"
                      onClick={handleBackspace}
                      disabled={submitting || pin.length === 0}
                      aria-label="Retroceder"
                    >
                      <Delete size={22} />
                    </button>
                  );
                }
                return (
                  <button
                    key={k}
                    type="button"
                    className="sls-key"
                    onClick={() => handleDigit(k)}
                    disabled={submitting}
                  >
                    {k}
                  </button>
                );
              })}
            </div>

            <div style={{ fontSize: '0.72rem', color: '#64748b', display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
              <Lock size={12} /> Verificación segura bcrypt en servidor
            </div>
          </div>
        )}
      </div>
    </div>
  );

  return isModal ? createPortal(content, document.body) : content;
}
