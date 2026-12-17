import React, { useState, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowLeft,
  Delete,
  Lock,
  Loader2,
  X,
  LogOut,
  Clock,
  Wifi,
  WifiOff,
  Settings,
} from 'lucide-react';
import pkg from '../../../package.json';
import { useNavigate } from 'react-router-dom';
import { useStaffSession } from '../../hooks/useStaffSession';
import { useAppSettings } from '../../hooks/useAppSettings';
import { useLanguage } from '../../i18n/LanguageContext';
import LanguageToggle from '../Common/LanguageToggle';
import TimeClockModal from './TimeClockModal';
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
  const { securityConfig, settings } = useAppSettings();
  const businessConfig = settings?.business_config || {};
  const { t, lang } = useLanguage();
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
  const [failedAvatars, setFailedAvatars] = useState({});

  // Estado de PIN
  const [pin, setPin] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [shake, setShake] = useState(false);
  const [showTimeClock, setShowTimeClock] = useState(false);
  const [nowClock, setNowClock] = useState(() =>
    new Date().toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })
  );
  const [isOnline, setIsOnline] = useState(() => (typeof navigator !== 'undefined' ? navigator.onLine : true));
  const [batteryPct, setBatteryPct] = useState(null);

  useEffect(() => {
    const timer = setInterval(() => {
      setNowClock(new Date().toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' }));
    }, 15000);
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    if (typeof navigator !== 'undefined' && typeof navigator.getBattery === 'function') {
      navigator.getBattery().then((b) => {
        setBatteryPct(Math.round(b.level * 100));
      }).catch(() => {});
    }
    return () => {
      clearInterval(timer);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  useEffect(() => {
    setMediaReady(false);
    setMediaError(false);
  }, [backdrop.mode, backdrop.imageUrl, backdrop.videoUrl]);

  const resetToPicker = useCallback(() => {
    setSelectedMember(null);
    setPin('');
    setErrorMsg('');
  }, []);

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
          setTimeout(() => submitPin(selectedMember, next), 55);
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

  // Teclado físico (PC / teclado Bluetooth en iPad)
  useEffect(() => {
    const onKeyDown = (e) => {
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
      } else if (isModal && e.key === 'Escape') {
        e.preventDefault();
        onClose?.();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    selectedMember,
    isModal,
    onClose,
    handleDigit,
    handleBackspace,
    resetToPicker,
  ]);

  const hasCustomImage = backdrop.mode === 'image' && Boolean(backdrop.imageUrl) && !mediaError;
  const hasCustomVideo = backdrop.mode === 'video' && Boolean(backdrop.videoUrl) && !mediaError;
  const showLogoFallback = (!hasCustomImage && !hasCustomVideo) || (hasCustomVideo && !mediaReady);

  const inPinStage = Boolean(selectedMember);

  const content = (
    <div
      className={`sls-root ${inPinStage ? 'is-pin-mode' : ''}`}
      style={{
        position: 'fixed',
        inset: 0,
        width: '100vw',
        height: '100dvh',
        zIndex: 12000,
      }}
      role="dialog"
      aria-modal="true"
      aria-label="Acceso de operarios"
    >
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

      {/* Patrón Seigaiha japonés en esquinas */}
      <svg className="sls-seigaiha sls-seigaiha-tr" viewBox="0 0 200 200" aria-hidden="true">
        <defs>
          <pattern id="seigaihaPattern" width="40" height="20" patternUnits="userSpaceOnUse">
            <path d="M0 20 A20 20 0 0 1 40 20 M-20 20 A20 20 0 0 1 20 20 M20 20 A20 20 0 0 1 60 20 M5 20 A15 15 0 0 1 35 20 M10 20 A10 10 0 0 1 30 20" fill="none" stroke="#d4af69" strokeWidth="1.2" />
          </pattern>
        </defs>
        <rect width="200" height="200" fill="url(#seigaihaPattern)" />
      </svg>
      <svg className="sls-seigaiha sls-seigaiha-bl" viewBox="0 0 200 200" aria-hidden="true">
        <rect width="200" height="200" fill="url(#seigaihaPattern)" />
      </svg>

      {/* Barra de Estado Superior */}
      <div className="sls-status-bar">
        <div className="sls-status-left">
          <span>{(businessConfig.issuerTradeName || businessConfig.brandName || 'BACHAN').toUpperCase()} · {(businessConfig.issuerCity || 'ALICANTE').toUpperCase()}</span>
        </div>
        <div className="sls-status-right">
          <span>{nowClock}</span>
          <span className="sls-status-conn">
            {isOnline ? <Wifi size={13} /> : <WifiOff size={13} color="#f87171" />}
          </span>
          {batteryPct !== null && <span>{batteryPct}%</span>}
          <span>BACHAN APP v{pkg.version}</span>
        </div>
      </div>

      {/* Barra superior discreta (Idioma + Fichaje siempre accesible + bloqueo/volver si es modal) */}
      <div className="sls-topbar-actions">
        <LanguageToggle variant="dark" />
        <button
          type="button"
          className="sls-top-action"
          onClick={() => setShowTimeClock(true)}
          title={t('auth.clockInTitle')}
          style={{ borderColor: 'rgba(245, 230, 200, 0.38)', color: '#f5e6c8' }}
        >
          <Clock size={14} />
          <span>{t('lock.clockInAction')}</span>
        </button>
        {isModal && activeStaff && (
          <>
            <button
              type="button"
              className="sls-top-action"
              onClick={() => {
                lockScreen();
                resetToPicker();
              }}
              title={t('lock.lockScreen')}
            >
              <LogOut size={14} />
              <span>{t('lock.lockScreen')}</span>
            </button>
            <button type="button" className="sls-top-action" onClick={onClose} aria-label={t('common.close')}>
              <X size={15} />
              <span>{t('common.back')}</span>
            </button>
          </>
        )}
      </div>

      {/* Escenario Principal (100dvh flexible: Hero arriba/centro, Perfiles en tercio inferior) */}
      <main className={`sls-stage ${inPinStage ? 'is-pin-mode' : ''}`}>
        {/* Bloque Hero: Logo Circular Ampliado + Firma Caligráfica Blanca Estática */}
        {showLogoFallback && (
          <div className={`sls-logo-hero ${inPinStage ? 'is-compact' : ''}`}>
            <div className="sls-logo-circle-wrap">
              <div className="sls-logo-halo" />
              <img
                src="/logo-bachan-teishoku.png"
                alt="BaChan Teishoku & Izakaya"
                className="sls-logo-img"
                draggable="false"
              />
            </div>
            <img
              src="/bachan-wordmark-white.png"
              alt="BaChan Teishoku Izakaya"
              className="sls-wordmark-img"
              draggable="false"
            />
          </div>
        )}

        {loadingDirectory && directory.length === 0 ? (
          <div className="sls-loading-wrap">
            <Loader2 size={28} className="animate-spin" style={{ margin: '0 auto 10px' }} />
            <p style={{ margin: 0, fontWeight: 700 }}>{t('lock.loadingProfiles')}</p>
          </div>
        ) : !inPinStage ? (
          <section className="sls-picker-block">
            <h1 className="sls-heading">{t('lock.whoIsWorking')}</h1>
            <p className="sls-subheading">Selecciona tu perfil para iniciar turno</p>

            <div className="sls-profiles-row">
              {directory.map((member) => {
                const isCurrent = activeStaff?.id === member.id;
                const roleMeta = getRoleMeta(member.role_id, member.role_label);
                const roleBadgeText = member.role_label || t(`roles.badges.${member.role_id}`, roleMeta.badge);
                const isAdminNoPhoto = member.role_id === 'admin' && (!member.avatar_url || failedAvatars[member.id]);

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
                      {member.avatar_url && !failedAvatars[member.id] ? (
                        <img
                          src={member.avatar_url}
                          alt={member.name}
                          onError={() =>
                            setFailedAvatars((prev) => ({ ...prev, [member.id]: true }))
                          }
                        />
                      ) : isAdminNoPhoto ? (
                        <div className="sls-admin-icon-wrap">
                          <Lock size={28} strokeWidth={1.8} />
                        </div>
                      ) : (
                        <span>{member.avatar_emoji || member.name.slice(0, 2).toUpperCase()}</span>
                      )}
                      {isCurrent && <span className="sls-tile-active-dot" title={t('lock.activeStaffDot')} />}
                      {member.preferred_language === 'ja' && (
                        <span
                          style={{
                            position: 'absolute',
                            top: '6px',
                            left: '6px',
                            padding: '1px 5px',
                            borderRadius: '6px',
                            background: 'rgba(15, 23, 42, 0.85)',
                            border: '1px solid rgba(245, 230, 200, 0.45)',
                            color: '#f5e6c8',
                            fontSize: '9px',
                            fontWeight: 900,
                            letterSpacing: '0.04em',
                          }}
                        >
                          JP
                        </span>
                      )}
                    </div>
                    <span className="sls-tile-name">{member.name}</span>
                    <span className="sls-tile-role">{roleBadgeText}</span>
                  </button>
                );
              })}
            </div>
          </section>
        ) : (
          <section className="sls-pin-stage" aria-label={`PIN ${selectedMember.name}`}>
            <button type="button" className="sls-back-btn" onClick={resetToPicker}>
              <ArrowLeft size={14} />
              <span>{t('lock.changeProfile')}</span>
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
                      {selectedMember.avatar_url && !failedAvatars[selectedMember.id] ? (
                        <img
                          src={selectedMember.avatar_url}
                          alt={selectedMember.name}
                          onError={() =>
                            setFailedAvatars((prev) => ({ ...prev, [selectedMember.id]: true }))
                          }
                        />
                      ) : (
                        <span>{selectedMember.avatar_emoji || selectedMember.name?.slice(0, 2).toUpperCase() || '👤'}</span>
                      )}
                    </div>
                    <div className="sls-pin-identity">
                      <h2 className="sls-pin-name">{selectedMember.name}</h2>
                      <span className="sls-tile-role">{t(`roles.badges.${selectedMember.role_id}`, roleMeta.badge)}</span>
                    </div>
                  </>
                );
              })()}
            </div>

            <div className={`sls-dots ${shake ? 'is-shake' : ''}`} aria-label="Indicador de PIN">
              {[0, 1, 2, 3].map((idx) => (
                <span key={idx} className={`sls-dot ${pin.length > idx ? 'is-filled' : ''}`} />
              ))}
            </div>

            <div className="sls-error" role="alert">
              {submitting ? (
                <span style={{ color: '#93c5fd', display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                  <Loader2 size={13} className="animate-spin" /> {t('lock.verifying')}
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
                      {t('lock.clear')}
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
                      aria-label={t('lock.backspace')}
                    >
                      <Delete size={20} />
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

            <div className="sls-pin-footer-note">
              <Lock size={11} /> {lang === 'ja' ? 'サーバー暗号化PIN認証' : 'Verificación cifrada en servidor'}
            </div>
          </section>
        )}
      </main>

      <TimeClockModal
        isOpen={showTimeClock}
        onClose={() => setShowTimeClock(false)}
      />
    </div>
  );

  return isModal ? createPortal(content, document.body) : content;
}
