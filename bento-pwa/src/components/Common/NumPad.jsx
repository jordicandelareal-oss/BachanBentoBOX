import React, { useEffect, useState, useRef, useCallback } from 'react';
import { Delete } from 'lucide-react';
import './NumPad.css';

/**
 * Custom NumPad component - hybrid touch + physical keyboard numeric keypad.
 * Props:
 *   value        - current string value displayed
 *   onChange     - called with the new string value
 *   onClose      - called when user taps outside, Done, Enter (last field), or Escape
 *   onConfirm    - optional callback on Enter/Tab/Done confirm (defaults to onClose)
 *   label        - optional label shown above the value display
 *   allowDecimal - allow '.' input (default true)
 */
export default function NumPad({
  value,
  onChange,
  onClose,
  onConfirm,
  label = '',
  allowDecimal = true,
}) {
  const display = value !== undefined && value !== null ? String(value) : '';
  const [isPristine, setIsPristine] = useState(true);
  const initialValueRef = useRef(display);
  const lastLabelRef = useRef(label);
  const activeTriggerRef = useRef(null);

  // Capture trigger element on initial mount so Enter/Tab knows where we came from
  useEffect(() => {
    if (document.activeElement && document.activeElement !== document.body) {
      activeTriggerRef.current = document.activeElement;
    }
  }, []);

  // Reset pristine state when switching fields (label changes)
  useEffect(() => {
    if (lastLabelRef.current !== label) {
      lastLabelRef.current = label;
      initialValueRef.current = display;
      setIsPristine(true);
    }
  }, [label, display]);

  const moveFocusToSibling = useCallback((direction = 1) => {
    const current = activeTriggerRef.current;
    const scope =
      current?.closest?.('[role="dialog"], .modal-content, .modal-card, .cockpit-grid, .bento-maker-container, form, main') ||
      document;
    const selector = '[data-keypad-trigger="true"]:not([disabled])';
    const all = Array.from(scope.querySelectorAll(selector)).filter((el) => {
      const style = window.getComputedStyle(el);
      return style.display !== 'none' && style.visibility !== 'hidden' && el.offsetParent !== null;
    });

    if (all.length === 0) return false;
    const idx = current ? all.indexOf(current) : -1;
    const nextIdx = idx === -1 ? (direction > 0 ? 0 : all.length - 1) : idx + direction;
    const nextEl = all[nextIdx];
    if (!nextEl) return false;

    activeTriggerRef.current = nextEl;
    requestAnimationFrame(() => {
      setTimeout(() => {
        if (typeof nextEl.focus === 'function') nextEl.focus({ preventScroll: false });
        nextEl.click?.();
      }, 30);
    });
    return true;
  }, []);

  const handleConfirm = useCallback(
    (advanceDir = 0) => {
      if (onConfirm) {
        onConfirm(display);
      }
      if (advanceDir !== 0 && moveFocusToSibling(advanceDir)) {
        return;
      }
      onClose?.();
    },
    [display, onConfirm, onClose, moveFocusToSibling]
  );

  const handleCancel = useCallback(() => {
    if (initialValueRef.current !== display && onChange) {
      onChange(initialValueRef.current);
    }
    onClose?.();
  }, [display, onChange, onClose]);

  const handleKey = useCallback(
    (key, clearAll = false) => {
      if (key === 'del') {
        setIsPristine(false);
        if (clearAll) {
          onChange('0');
          return;
        }
        onChange(display.slice(0, -1) || '0');
        return;
      }
      if (key === '.') {
        if (!allowDecimal) return;
        if (isPristine) {
          setIsPristine(false);
          onChange('0.');
          return;
        }
        if (display.includes('.')) return;
        onChange((display || '0') + '.');
        return;
      }
      if (key === 'done') {
        handleConfirm(0);
        return;
      }
      // Digit 0-9
      if (isPristine) {
        setIsPristine(false);
        onChange(key);
        return;
      }
      const next = display === '0' ? key : display + key;
      onChange(next);
    },
    [allowDecimal, display, handleConfirm, isPristine, onChange]
  );

  // Hybrid physical keyboard listener in capture phase
  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        handleCancel();
        return;
      }
      if (e.key === 'Enter' || e.code === 'NumpadEnter') {
        e.preventDefault();
        e.stopPropagation();
        handleConfirm(1);
        return;
      }
      if (e.key === 'Tab') {
        e.preventDefault();
        e.stopPropagation();
        handleConfirm(e.shiftKey ? -1 : 1);
        return;
      }
      if (e.key === 'Backspace' || e.key === 'Delete') {
        e.preventDefault();
        e.stopPropagation();
        handleKey('del', e.ctrlKey || e.metaKey);
        return;
      }
      if (e.key === '.' || e.key === ',' || e.code === 'NumpadDecimal') {
        e.preventDefault();
        e.stopPropagation();
        handleKey('.');
        return;
      }
      if (/^[0-9]$/.test(e.key)) {
        e.preventDefault();
        e.stopPropagation();
        handleKey(e.key);
        return;
      }
      if (e.code && e.code.startsWith('Numpad') && /^[0-9]$/.test(e.code.slice(-1))) {
        e.preventDefault();
        e.stopPropagation();
        handleKey(e.code.slice(-1));
      }
    };

    window.addEventListener('keydown', onKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', onKeyDown, { capture: true });
  }, [handleCancel, handleConfirm, handleKey]);

  const KEYS = [
    ['7', '8', '9'],
    ['4', '5', '6'],
    ['1', '2', '3'],
    ['.', '0', 'del'],
  ];

  const preventFocus = (e) => e.preventDefault();

  return (
    <>
      {/* Backdrop */}
      <div className="numpad-backdrop" onClick={() => handleConfirm(0)} />

      {/* Sheet */}
      <div className="numpad-sheet" role="dialog" aria-label={label || 'Teclado numérico'}>
        {/* Preview bar */}
        <div className="numpad-preview">
          <span className="numpad-label">{label}</span>
          <div className="numpad-display">
            <span className={`numpad-value ${isPristine && display && display !== '0' ? 'is-pristine' : ''}`}>
              {display || '0'}
            </span>
          </div>
        </div>

        {/* Done bar */}
        <div className="numpad-done-row">
          <button
            type="button"
            className="numpad-done-btn"
            onMouseDown={preventFocus}
            onClick={() => handleConfirm(0)}
          >
            Hecho ✓
          </button>
        </div>

        {/* Keys */}
        <div className="numpad-grid">
          {KEYS.map((row, ri) =>
            row.map((k) => (
              <button
                key={`${ri}-${k}`}
                type="button"
                className={`numpad-key ${k === 'del' ? 'del' : ''} ${k === 'done' ? 'done' : ''}`}
                onMouseDown={preventFocus}
                onClick={() => handleKey(k)}
              >
                {k === 'del' ? <Delete size={20} /> : k}
              </button>
            ))
          )}
        </div>
      </div>
    </>
  );
}
