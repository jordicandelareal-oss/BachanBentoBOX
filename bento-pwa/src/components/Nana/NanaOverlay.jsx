import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Mic, Send, X, Cloud, AlertCircle, Camera, CheckCircle2, Loader2 } from 'lucide-react';
import Webcam from 'react-webcam';
import { useLanguage } from '../../i18n/LanguageContext';
import './NanaOverlay.css';

export default function NanaOverlay({
  isVisible,
  onClose,
  statusText,
  aiResponse = '',
  pendingActions = [],
  onConfirmAction,
  onDismissAction,
  confirmingActionId = null,
  nanaState = 'IDLE', // IDLE, THINKING, SYNCING, SPEAKING, ERROR
  onSendMessage,
  initialVisionMode = false,
}) {
  const { lang, t } = useLanguage();
  const [inputValue, setInputValue] = useState('');
  const [isListening, setIsListening] = useState(false);
  const [isVisionActive, setIsVisionActive] = useState(initialVisionMode);
  const webcamRef = useRef(null);
  const recognitionRef = useRef(null);

  useEffect(() => {
    if (isVisible) {
      setIsVisionActive(initialVisionMode);
    }
  }, [isVisible, initialVisionMode]);

  const handleSend = useCallback((text = inputValue) => {
    const finalMessage =
      text ||
      (isVisionActive
        ? lang === 'ja'
          ? 'カメラに映っている食材や料理を特定してください。'
          : 'Identifica lo que ves en la imagen.'
        : '');
    const trimmedMessage = typeof finalMessage === 'string' ? finalMessage.trim() : '';

    if (trimmedMessage || isVisionActive) {
      let imageBase64 = null;
      if (isVisionActive && webcamRef.current) {
        const screenshot = webcamRef.current.getScreenshot();
        if (screenshot) {
          imageBase64 = screenshot.split(',')[1];
          setIsVisionActive(false);
        }
      }
      onSendMessage(trimmedMessage, imageBase64);
      setInputValue('');
    }
  }, [inputValue, isVisionActive, lang, onSendMessage]);

  useEffect(() => {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) return;

    const rec = new SpeechRecognition();
    rec.continuous = false;
    rec.lang = lang === 'ja' ? 'ja-JP' : 'es-ES';
    rec.interimResults = false;

    rec.onresult = (event) => {
      const transcript = event.results[0][0].transcript;
      handleSend(transcript);
      setIsListening(false);
    };

    rec.onerror = () => {
      setIsListening(false);
    };

    rec.onend = () => {
      setIsListening(false);
    };

    recognitionRef.current = rec;
  }, [lang, handleSend]);

  const handleMicClick = () => {
    if (!recognitionRef.current) return;
    if (isListening) {
      recognitionRef.current.stop();
      setIsListening(false);
    } else {
      recognitionRef.current.lang = lang === 'ja' ? 'ja-JP' : 'es-ES';
      recognitionRef.current.start();
      setIsListening(true);
    }
  };

  if (!isVisible) return null;

  const isThinking = nanaState === 'THINKING' || nanaState === 'SYNCING';
  const isError = nanaState === 'ERROR';
  const resolvedStatus = statusText || t('nana.greeting');

  const renderActionSummary = (act) => {
    if (act.type === 'update_ingredient') {
      const changes = [];
      if (act.proposed?.purchase_price !== undefined) {
        changes.push(`Precio: ${act.current?.purchase_price ?? '—'} € → ${act.proposed.purchase_price} €`);
      }
      if (act.proposed?.stock !== undefined) {
        changes.push(`Stock: ${act.current?.stock ?? 0} → ${act.proposed.stock}`);
      }
      if (act.proposed?.storage_location !== undefined) {
        changes.push(`Ubicación: ${act.current?.storage_location || '—'} → ${act.proposed.storage_location}`);
      }
      return (
        <>
          <div className="nana-action-title">📦 {act.ingredient_name}</div>
          <div className="nana-action-detail">{changes.join(' · ')}</div>
          {act.reason && <div className="nana-action-reason">{act.reason}</div>}
        </>
      );
    }
    if (act.type === 'supplier_order_draft') {
      return (
        <>
          <div className="nana-action-title">🛒 Pedido borrador: {act.provider_name}</div>
          <div className="nana-action-detail">
            {(act.items || []).length} artículos bajo mínimo sugeridos para reposición.
          </div>
        </>
      );
    }
    if (act.type === 'create_recipe_draft') {
      return (
        <>
          <div className="nana-action-title">📋 Borrador receta: {act.name}</div>
          <div className="nana-action-detail">
            Tipo: {act.recipe_type} · Oculta en TPV (is_published = false)
          </div>
        </>
      );
    }
    if (act.type === 'log_waste') {
      return (
        <>
          <div className="nana-action-title">🗑️ Registrar Merma: {act.ingredient_name}</div>
          <div className="nana-action-detail">
            Descontar: -{act.quantity} {act.unit} (Stock actual: {act.current_stock} {act.unit})
          </div>
          {act.reason && <div className="nana-action-reason">{act.reason}</div>}
        </>
      );
    }
    return <div className="nana-action-title">{act.type}</div>;
  };

  return (
    <div className={`nana-overlay ${isVisible ? 'visible' : ''} ${isError ? 'error' : ''} ${isVisionActive ? 'vision-active' : ''}`}>
      <button className="close-btn" onClick={onClose}>
        <X size={24} />
      </button>

      <div className="overlay-content">
        <div className="avatar-container">
          <div className={`logo-border ${isThinking ? 'spinning' : ''} ${isError ? 'error-border' : ''}`}>
            <img
              src="/logo-bachan-teishoku.png"
              alt="Nana"
              className="nana-avatar-img"
            />
          </div>
          {nanaState === 'SYNCING' && (
            <div className="status-badge">
              <Cloud size={14} color="#fff" />
            </div>
          )}
          {isError && (
            <div className="status-badge error-bg">
              <AlertCircle size={14} color="#fff" />
            </div>
          )}
        </div>

        <h2 className={`status-text ${isError ? 'text-error' : ''}`}>
          {isError
            ? t('nana.errorStatus')
            : isListening
            ? t('nana.listening')
            : isVisionActive
            ? t('nana.seeing')
            : resolvedStatus}
        </h2>

        <div className="center-display">
          {isVisionActive ? (
            <div className="camera-preview-container">
              <Webcam
                audio={false}
                ref={webcamRef}
                screenshotFormat="image/jpeg"
                videoConstraints={{ facingMode: 'environment' }}
                className="nana-webcam"
              />
              <div className="camera-scan-line"></div>
            </div>
          ) : (
            <>
              {aiResponse && (
                <div className={`response-container ${isError ? 'response-error' : ''}`}>
                  <p className="response-text" style={{ whiteSpace: 'pre-line' }}>{aiResponse}</p>
                </div>
              )}

              {Array.isArray(pendingActions) && pendingActions.length > 0 && (
                <div className="nana-pending-actions">
                  {pendingActions.map((act) => {
                    const isSaving = confirmingActionId === act.id;
                    return (
                      <div key={act.id} className="nana-action-card">
                        {renderActionSummary(act)}
                        <div className="nana-action-buttons">
                          <button
                            type="button"
                            className="nana-btn-cancel"
                            disabled={isSaving}
                            onClick={() => onDismissAction?.(act.id)}
                          >
                            {t('nana.cancelAction')}
                          </button>
                          <button
                            type="button"
                            className="nana-btn-confirm"
                            disabled={isSaving}
                            onClick={() => onConfirmAction?.(act)}
                          >
                            {isSaving ? <Loader2 size={15} className="animate-spin" /> : <CheckCircle2 size={15} />}
                            <span>{t('nana.confirmAction')}</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}

          {!isVisionActive && isThinking && !aiResponse && (
            <div className="thinking-dots">
              <span className="dot"></span>
              <span className="dot"></span>
              <span className="dot"></span>
            </div>
          )}
        </div>

        <div className="input-group">
          {!isVisionActive && !isListening && !isThinking && (
            <div className="nana-quick-chips">
              <button
                type="button"
                className="nana-quick-chip"
                onClick={() => handleSend(t('nana.quickBriefingPrompt'))}
              >
                {t('nana.quickBriefing')}
              </button>
              <button
                type="button"
                className="nana-quick-chip"
                onClick={() => handleSend(t('nana.quickPriceImpactPrompt'))}
              >
                {t('nana.quickPriceImpact')}
              </button>
              <button
                type="button"
                className="nana-quick-chip"
                onClick={() => handleSend(t('nana.quickAuditCashPrompt'))}
              >
                {t('nana.quickAuditCash')}
              </button>
            </div>
          )}

          {!isListening && !isThinking && (
            <div className="text-input-container">
              <button
                className={`vision-toggle ${isVisionActive ? 'active' : ''}`}
                onClick={() => setIsVisionActive(!isVisionActive)}
                title={t('nana.activateVision')}
              >
                <Camera size={20} />
              </button>
              <div className="text-input-wrapper">
                <input
                  type="text"
                  placeholder={isVisionActive ? t('nana.inputPlaceholderVision') : t('nana.inputPlaceholderChat')}
                  value={inputValue}
                  onChange={(e) => setInputValue(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && handleSend()}
                  className="nana-input"
                />
                <button className="send-btn" onClick={() => handleSend()}>
                  <Send size={18} />
                </button>
              </div>
            </div>
          )}

          <div className="mic-wrapper">
            <button
              className={`mic-btn ${isListening ? 'active' : ''}`}
              onClick={handleMicClick}
              disabled={isThinking}
            >
              <Mic size={32} />
            </button>
            <p className="mic-hint">
              {isListening ? t('nana.micStop') : t('nana.micStart')}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
