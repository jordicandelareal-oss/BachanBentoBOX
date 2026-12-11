import React from 'react';
import { useLanguage } from '../../i18n/LanguageContext';

/**
 * Conmutador táctil compacto ES | 日本語
 * Variantes:
 *  - 'dark'  (cabecera principal y StaffLockScreen)
 *  - 'light' (pantallas claras)
 *  - 'qr'    (Carta Digital QR pública)
 */
export default function LanguageToggle({ variant = 'dark', className = '', style = {} }) {
  const { lang, setLang, t } = useLanguage();

  const isDark = variant === 'dark';
  const isQr = variant === 'qr';

  const containerStyle = {
    display: 'inline-flex',
    alignItems: 'center',
    padding: '2px',
    borderRadius: '999px',
    border: isDark
      ? '1px solid rgba(245, 230, 200, 0.28)'
      : isQr
        ? '1px solid rgba(15, 23, 42, 0.14)'
        : '1px solid #cbd5e1',
    background: isDark
      ? 'rgba(15, 23, 42, 0.55)'
      : isQr
        ? 'rgba(255, 255, 255, 0.92)'
        : '#f1f5f9',
    backdropFilter: isDark || isQr ? 'blur(8px)' : undefined,
    gap: '2px',
    flexShrink: 0,
    ...style,
  };

  const getBtnStyle = (active) => ({
    border: 'none',
    borderRadius: '999px',
    padding: isQr ? '5px 10px' : '4px 8px',
    fontSize: isQr ? '0.76rem' : '0.7rem',
    fontWeight: 800,
    lineHeight: 1.15,
    cursor: 'pointer',
    transition: 'all 0.16s ease',
    whiteSpace: 'nowrap',
    background: active
      ? isDark
        ? '#f5e6c8'
        : '#0c1c2e'
      : 'transparent',
    color: active
      ? isDark
        ? '#0c1c2e'
        : '#ffffff'
      : isDark
        ? 'rgba(241, 245, 249, 0.78)'
        : '#475569',
  });

  return (
    <div
      className={`lang-toggle-pill ${className}`.trim()}
      role="group"
      aria-label="Selector de idioma / 言語切替"
      style={containerStyle}
    >
      <button
        type="button"
        onClick={() => setLang('es')}
        aria-pressed={lang === 'es'}
        title={t('lang.switchToEs')}
        style={getBtnStyle(lang === 'es')}
      >
        ES
      </button>
      <button
        type="button"
        onClick={() => setLang('ja')}
        aria-pressed={lang === 'ja'}
        title={t('lang.switchToJa')}
        style={getBtnStyle(lang === 'ja')}
      >
        日本語
      </button>
    </div>
  );
}
