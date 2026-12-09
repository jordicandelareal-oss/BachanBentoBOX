import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowLeft,
  Delete,
  Lock,
  Loader2,
  X,
  LogOut,
  Settings,
  Power,
  ShieldAlert,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../hooks/useAuth';
import { useStaffSession } from '../../hooks/useStaffSession';
import { useAppSettings } from '../../hooks/useAppSettings';
import './StaffLockScreen.css';

const KEYPAD_KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'CLEAR', '0', 'BACK'];

const ROLE_UI_META = {
  admin: { badge: 'ADMIN', accent: '#f5e6c8' },
  head_chef: { badge: 'JEFE COCINA', accent: '#f59e0b' },
  cook: { badge: 'COCINERO', accent: '#10b981' },
  floor_manager: { badge: 'RESP. SALA', accent: '#38bdf8' },
  waiter: { badge: 'CAMARERO', accent: '#a78bfa' },
};

const getRoleMeta = (roleId, fallbackLabel) =>
  ROLE_UI_META[roleId] || {
    badge: String(fallbackLabel || 'EQUIPO').slice(0, 12).toUpperCase(),
    accent: '#f5e6c8',
  };

export default function StaffLockScreen({ isModal = false, onClose }) {
  const navigate = useNavigate();
  const { signOut } = useAuth();
  const { securityConfig } = useAppSettings();
  const {
    directory,
    activeStaff,
    loadingDirectory,
    verifyAndSelectStaff,
    lockScreen,
  } = useStaffSession();

  const backdrop = securityConfig?.login_backdrop || { mode: 'logo', imageUrl: '', videoUrl: '' };
  const [mediaReady, setMediaReady] = useState(false);
  const [mediaError, setMediaError] = useState(false);

  // Estado de selección
  const [selectedMember, setSelectedMember] = useState(null);
  const [manageMode, setManageMode] = useState(false); // true => tras validar PIN Admin abre /settings?tab=users
  const [selectingAdminForManage, setSelectingAdminForManage] = useState(false);
  const [showLogoutDeviceConfirm, setShowLogoutDeviceConfirm] = useState(false);

  // Estado de PIN
  const [pin, setPin] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [shake, setShake] = useState(false);

  useEffect(() => {
    setMediaReady(false);
    setMediaError(false);
  }, [backdrop.mode, backdrop.imageUrl, backdrop.videoUrl]);

  const adminMembers = useMemo(
    () => directory.filter((m) => m.role_id === 'admin'),
    [directory]
  );

  const resetToPicker = useCallback(() => {
    setSelectedMember(null);
    setManageMode(false);
    setSelectingAdminForManage(false);
    setPin('');
    setErrorMsg('');
  }, []);

  const submitPin = useCallback(
    async (member, code, goManage) => {
      if (!member || code.length !== 4) return;
      setSubmitting(true);
      setErrorMsg('');
      const res = await verifyAndSelectStaff(member.id, code);
      setSubmitting(false);

      if (res.ok) {
        setPin('');
        setSelectedMember(null);
        setManageMode(false);
        setSelectingAdminForManage(false);
        if (goManage && res.staff?.permissions?.can_manage_users_settings) {
          navigate('/settings?tab=users', { replace: true });
        } else if (res.landingRoute) {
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
          setTimeout(() => submitPin(selectedMember, next, manageMode), 55);
        }
        return next;
      });
    },
    [submitting, selectedMember, submitPin, manageMode]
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

  // Teclado físico (PC / teclado Bluetooth en iPad)
  useEffect(() => {
    const onKeyDown = (e) => {
      if (showLogoutDeviceConfirm) {
        if (e.key === 'Escape') setShowLogoutDeviceConfirm(false);
        return;
      }
      if (selectedMember) {
        if (e.key >= '0' && e.key <= '9') {
          e.preventDefault();
          handleDigit(e.key);
        } else if (e.key === 'Backspace') {
          e.preventDefault();
          handleBackspace();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          resetToPicker();
        }
      } else if (selectingAdminForManage && e.key === 'Escape') {
        e.preventDefault();
        resetToPicker();
      } else if (isModal && e.key === 'Escape') {
        e.preventDefault();
        onClose?.();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    selectedMember,
    selectingAdminForManage,
    showLogoutDeviceConfirm,
    isModal,
    onClose,
    handleDigit,
    handleBackspace,
    resetToPicker,
  ]);

  const handleManageClick = () => {
    if (adminMembers.length === 0) {
      setErrorMsg('No hay perfiles de Administrador activos.');
      return;
    }
    setManageMode(true);
    setPin('');
    setErrorMsg('');
    if (adminMembers.length === 1) {
      setSelectedMember(adminMembers[0]);
      setSelectingAdminForManage(false);
    } else {
      setSelectingAdminForManage(true);
    }
  };

  const handleConfirmLogoutDevice = async () => {
    try {
      await signOut?.();
    } catch {
      // ignore
    }
    localStorage.removeItem('bachan_admin_token');
    lockScreen();
    window.location.href = '/';
  };

  const hasCustomImage = backdrop.mode === 'image' && Boolean(backdrop.imageUrl) && !mediaError;
  const hasCustomVideo = backdrop.mode === 'video' && Boolean(backdrop.videoUrl) && !mediaError;
  const showLogoFallback = (!hasCustomImage && !hasCustomVideo) || (hasCustomVideo && !mediaReady);

  const visibleProfiles = selectingAdminForManage ? adminMembers : directory;
  const inPinStage = Boolean(selectedMember);

  const content = (
    <div className="sls-overlay" role="dialog" aria-modal="true" aria-label="Acceso de operarios">
      {/* CAPA DE FONDO MULTIMEDIA (Logo nocturno / Imagen full-screen / Vídeo intro) */}
      <div className="sls-backdrop-layer" aria-hidden="true">
        {hasCustomImage && (
          <img
            src={backdrop.imageUrl}
            alt=""
            className={`sls-backdrop-media ${mediaReady ? 'is-ready' : ''}`}
            onLoad={() => setMediaReady(true)}
            onError={() => setMediaError(true)}
          />
        )}

        {hasCustomVideo && (
          <video
            src={backdrop.videoUrl}
            autoPlay
            loop
            muted
            playsInline
            className={`sls-backdrop-media ${mediaReady ? 'is-ready' : ''}`}
            onCanPlay={() => setMediaReady(true)}
            onError={() => setMediaError(true)}
          />
        )}

        {(hasCustomImage || hasCustomVideo) && <div className="sls-backdrop-vignette" />}

        {showLogoFallback && (
          <div className="sls-sakura-field">
            <span className="sls-petal" />
            <span className="sls-petal" />
            <span className="sls-petal" />
            <span className="sls-petal" />
            <span className="sls-petal" />
            <span className="sls-petal" />
          </div>
        )}
      </div>

      {/* Velo blur suave al abrir el teclado PIN */}
      <div className={`sls-pin-veil ${inPinStage ? 'is-active' : ''}`} aria-hidden="true" />

      {/* Barra superior (solo si se abrió como modal de cambio rápido) */}
      <div className="sls-topbar">
        {isModal && activeStaff && (
          <>
            <button
              type="button"
              className="sls-top-action"
              onClick={() => {
                lockScreen();
                resetToPicker();
              }}
              title="Bloquear pantalla hasta introducir PIN"
            >
              <LogOut size={14} />
              <span>Bloquear pantalla</span>
            </button>
            <button type="button" className="sls-top-action" onClick={onClose} aria-label="Cerrar">
              <X size={15} />
              <span>Volver</span>
            </button>
          </>
        )}
      </div>

      {/* Escenario Principal */}
      <main className="sls-stage">
        {/* Nuevo Logo Circular BaChan con Halo Cálido (siempre visible en modo logo o como fallback de vídeo) */}
        {showLogoFallback && (
          <div className={`sls-logo-hero ${inPinStage ? 'is-receded' : ''}`}>
            <div className="sls-logo-halo" />
            <img
              src="/logo-bachan-teishoku.png"
              alt="BaChan Teishoku & Izakaya"
              className="sls-logo-img"
            />
          </div>
        )}

        {loadingDirectory && directory.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '32px 16px', color: '#cbd5e1' }}>
            <Loader2 size={30} className="animate-spin" style={{ margin: '0 auto 12px' }} />
            <p style={{ margin: 0, fontWeight: 700 }}>Cargando perfiles del equipo...</p>
          </div>
        ) : !inPinStage ? (
          <section className="sls-picker-block">
            <h1 className="sls-heading">
              {selectingAdminForManage
                ? 'Selecciona un Administrador'
                : '¿Quién está trabajando hoy?'}
            </h1>
            {selectingAdminForManage && (
              <p className="sls-subheading">
                Introduce tu PIN de Administrador para gestionar Usuarios y Perfiles
              </p>
            )}

            <div className="sls-profiles-row">
              {visibleProfiles.map((member) => {
                const isCurrent = activeStaff?.id === member.id;
                const roleMeta = getRoleMeta(member.role_id, member.role_label);

                return (
                  <button
                    key={member.id}
                    type="button"
                    className={`sls-profile-tile ${isCurrent ? 'is-current' : ''}`}
                    style={{
                      '--role-accent': roleMeta.accent,
                      '--tile-color': member.avatar_color || '#1e293b',
                    }}
                    onClick={() => {
                      setSelectedMember(member);
                      setPin('');
                      setErrorMsg('');
                    }}
                  >
                    <div className="sls-tile-square">
                      {member.avatar_url ? (
                        <img src={member.avatar_url} alt={member.name} />
                      ) : (
                        <span>{member.avatar_emoji || member.name.slice(0, 2).toUpperCase()}</span>
                      )}
                      {isCurrent && <span className="sls-tile-active-dot" title="Operario activo" />}
                    </div>
                    <span className="sls-tile-name">{member.name}</span>
                    <span className="sls-tile-role">{roleMeta.badge}</span>
                  </button>
                );
              })}

              {/* Mosaicos de Acceso Rápido al final de la fila */}
              {!selectingAdminForManage ? (
                <>
                  <button
                    type="button"
                    className="sls-profile-tile is-utility"
                    onClick={handleManageClick}
                    title="Gestionar usuarios, perfiles y PINs (requiere PIN de Administrador)"
                  >
                    <div className="sls-tile-square">
                      <Settings size={36} strokeWidth={1.6} />
                    </div>
                    <span className="sls-tile-name">Gestionar</span>
                    <span className="sls-tile-role">ADMIN PIN</span>
                  </button>

                  <button
                    type="button"
                    className="sls-profile-tile is-utility is-danger"
                    onClick={() => setShowLogoutDeviceConfirm(true)}
                    title="Cerrar sesión maestra de este dispositivo"
                  >
                    <div className="sls-tile-square">
                      <Power size={34} strokeWidth={1.6} />
                    </div>
                    <span className="sls-tile-name">Cerrar Disp.</span>
                    <span className="sls-tile-role">SALIR</span>
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="sls-profile-tile is-utility"
                  onClick={resetToPicker}
                >
                  <div className="sls-tile-square">
                    <ArrowLeft size={34} strokeWidth={1.7} />
                  </div>
                  <span className="sls-tile-name">Volver</span>
                  <span className="sls-tile-role">PERFILES</span>
                </button>
              )}
            </div>
          </section>
        ) : (
          <section className="sls-pin-stage" aria-label={`PIN de ${selectedMember.name}`}>
            <button type="button" className="sls-back-btn" onClick={resetToPicker}>
              <ArrowLeft size={15} />
              <span>Cambiar perfil</span>
            </button>

            <div className="sls-pin-avatar-wrap">
              {(() => {
                const roleMeta = getRoleMeta(selectedMember.role_id, selectedMember.role_label);
                return (
                  <>
                    <div
                      className="sls-pin-avatar-square"
                      style={{
                        '--role-accent': roleMeta.accent,
                        '--tile-color': selectedMember.avatar_color || '#1e293b',
                      }}
                    >
                      {selectedMember.avatar_url ? (
                        <img src={selectedMember.avatar_url} alt={selectedMember.name} />
                      ) : (
                        <span>{selectedMember.avatar_emoji || '👤'}</span>
                      )}
                    </div>
                    <h2 className="sls-pin-name">{selectedMember.name}</h2>
                    <span className="sls-tile-role">{roleMeta.badge}</span>
                  </>
                );
              })()}
              {manageMode && (
                <span className="sls-manage-pill">Acceso directo → Ajustes de Usuarios</span>
              )}
            </div>

            <div className={`sls-dots ${shake ? 'is-shake' : ''}`} aria-label="Indicador de PIN">
              {[0, 1, 2, 3].map((idx) => (
                <span key={idx} className={`sls-dot ${pin.length > idx ? 'is-filled' : ''}`} />
              ))}
            </div>

            <div className="sls-error" role="alert">
              {submitting ? (
                <span style={{ color: '#93c5fd', display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                  <Loader2 size={14} className="animate-spin" /> Verificando PIN...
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
              <Lock size={12} /> Verificación cifrada en servidor
            </div>
          </section>
        )}
      </main>

      {/* Confirmación Rápida: Cerrar Dispositivo (Capa 1) */}
      {showLogoutDeviceConfirm && (
        <div className="sls-confirm-box" onClick={() => setShowLogoutDeviceConfirm(false)}>
          <div className="sls-confirm-card" onClick={(e) => e.stopPropagation()}>
            <ShieldAlert size={36} color="#f87171" style={{ margin: '0 auto' }} />
            <h3>¿Cerrar sesión de este dispositivo?</h3>
            <p>
              Se desvinculará la sesión maestra de este navegador/iPad. Para volver a entrar se solicitará cuenta Supabase Auth o llave de acceso.
            </p>
            <div className="sls-confirm-actions">
              <button
                type="button"
                className="sls-confirm-btn"
                onClick={() => setShowLogoutDeviceConfirm(false)}
              >
                Cancelar
              </button>
              <button
                type="button"
                className="sls-confirm-btn is-danger"
                onClick={handleConfirmLogoutDevice}
              >
                Cerrar Dispositivo
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );

  return isModal ? createPortal(content, document.body) : content;
}
