const PRINT_SETTINGS_KEY = 'bachan_tpv_print_settings_v1';

export const DEFAULT_PRINT_SETTINGS = {
  autoPrintKitchen: false,
  autoPrintReceipt: false,
};

export function getPrintSettings() {
  try {
    const raw = localStorage.getItem(PRINT_SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_PRINT_SETTINGS };
    const parsed = JSON.parse(raw);
    return {
      autoPrintKitchen: Boolean(parsed?.autoPrintKitchen),
      autoPrintReceipt: Boolean(parsed?.autoPrintReceipt),
    };
  } catch {
    return { ...DEFAULT_PRINT_SETTINGS };
  }
}

export function savePrintSettings(patch = {}) {
  const current = getPrintSettings();
  const next = {
    autoPrintKitchen:
      patch.autoPrintKitchen !== undefined ? Boolean(patch.autoPrintKitchen) : current.autoPrintKitchen,
    autoPrintReceipt:
      patch.autoPrintReceipt !== undefined ? Boolean(patch.autoPrintReceipt) : current.autoPrintReceipt,
  };
  try {
    localStorage.setItem(PRINT_SETTINGS_KEY, JSON.stringify(next));
    window.dispatchEvent(new CustomEvent('bachan:print-settings-changed', { detail: next }));
  } catch {
    // ignore storage quota errors
  }
  return next;
}
