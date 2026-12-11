import React, { createContext, useContext, useState, useEffect, useCallback, useMemo } from 'react';
import es from './es';
import ja from './ja';

const LANG_STORAGE_KEY = 'bachan_ui_lang_v1';
const DICTIONARIES = { es, ja };

// Traducción de categorías habituales del restaurante en carta / TPV / almacén
const CATEGORY_JA_MAP = {
  teishoku: '定食',
  bento: '弁当',
  bentos: '弁当',
  'e-bento': 'E-弁当',
  'e-bentos': 'E-弁当',
  sushi: '寿司',
  natto: '納豆',
  extras: 'サイド・追加',
  arroz: 'ご飯もの',
  carne: '肉料理',
  pescado: '魚料理',
  bebidas: 'ドリンク',
  bebida: 'ドリンク',
  postres: 'デザート',
  postre: 'デザート',
  entrantes: '前菜・おつまみ',
  otsumami: 'おつまみ',
  ramen: 'ラーメン',
  donburi: '丼もの',
  onigiri: 'おにぎり',
  salsas: 'ソース・タレ',
  salsa: 'ソース・タレ',
  guarniciones: '付け合わせ',
  guarnicion: '付け合わせ',
  proteinas: '肉・魚（メイン）',
  proteina: '肉・魚',
  verduras: '野菜',
  despensa: '乾物・調味料',
  packaging: '容器・包材',
  envases: '容器・包材',
  limpieza: '清掃・消耗品',
  otros: 'その他',
};

const STORAGE_LOC_JA_MAP = {
  'camara frio': '冷蔵庫',
  congelador: '冷凍庫',
  secos: '常温・乾物',
  'despensa asiatica': '日本・アジア食材庫',
  barra: 'バー・ドリンク',
};

function normalizeKey(str) {
  return String(str || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function resolvePath(obj, path) {
  if (!obj || !path) return undefined;
  const parts = String(path).split('.');
  let cur = obj;
  for (const part of parts) {
    if (cur == null || typeof cur !== 'object' || !(part in cur)) return undefined;
    cur = cur[part];
  }
  return cur;
}

function interpolate(str, params) {
  if (typeof str !== 'string' || !params || typeof params !== 'object') return str;
  return str.replace(/\{\{(\w+)\}\}/g, (_, k) =>
    params[k] !== undefined && params[k] !== null ? String(params[k]) : ''
  );
}

export function normalizeLang(value) {
  const clean = String(value || '').trim().toLowerCase();
  return clean === 'ja' || clean === 'jp' ? 'ja' : 'es';
}

function readInitialLang() {
  if (typeof window !== 'undefined') {
    try {
      const urlParams = new URLSearchParams(window.location.search);
      const urlLang = urlParams.get('lang');
      if (urlLang === 'ja' || urlLang === 'jp' || urlLang === 'es') {
        return normalizeLang(urlLang);
      }
    } catch {
      // ignore URL parsing issues
    }
    try {
      const saved = localStorage.getItem(LANG_STORAGE_KEY);
      if (saved === 'ja' || saved === 'es') return saved;
    } catch {
      // ignore storage issues
    }
  }
  return 'es';
}

export function getLocalizedNameForLang(item, lang = 'es') {
  if (!item) return '';
  if (typeof item === 'string') return item;
  if (lang === 'ja') {
    const jaName =
      (typeof item.name_ja === 'string' && item.name_ja.trim()) ||
      (typeof item.japanese_name === 'string' && item.japanese_name.trim()) ||
      '';
    if (jaName) return jaName;
  }
  return item.name || item.label || '';
}

export function getLocalizedDescriptionForLang(item, lang = 'es') {
  if (!item) return '';
  if (lang === 'ja') {
    const jaDesc = typeof item.description_ja === 'string' ? item.description_ja.trim() : '';
    if (jaDesc) return jaDesc;
  }
  return item.description || '';
}

export function translateCategoryForLang(name, lang = 'es') {
  if (!name) return '';
  if (lang !== 'ja') return name;
  const hit = CATEGORY_JA_MAP[normalizeKey(name)];
  return hit || name;
}

export function translateStorageLocationForLang(loc, lang = 'es') {
  if (!loc) return '';
  if (lang !== 'ja') return loc;
  return STORAGE_LOC_JA_MAP[normalizeKey(loc)] || loc;
}

export function translateAllergenForLang(id, lang = 'es', short = false) {
  const dict = DICTIONARIES[lang] || es;
  const entry = dict?.allergens?.[id] || es.allergens?.[id];
  if (!entry) return id;
  return short ? entry.short : entry.label;
}

const LanguageContext = createContext(null);

export function LanguageProvider({ children }) {
  const [lang, setLangState] = useState(() => readInitialLang());

  const setLang = useCallback((next) => {
    const normalized = normalizeLang(next);
    setLangState(normalized);
    try {
      localStorage.setItem(LANG_STORAGE_KEY, normalized);
    } catch {
      // ignore
    }
  }, []);

  const toggleLang = useCallback(() => {
    setLangState((prev) => {
      const next = prev === 'ja' ? 'es' : 'ja';
      try {
        localStorage.setItem(LANG_STORAGE_KEY, next);
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.lang = lang;
    }
  }, [lang]);

  const t = useCallback(
    (key, params) => {
      const dict = DICTIONARIES[lang] || es;
      let val = resolvePath(dict, key);
      if (val === undefined) {
        val = resolvePath(es, key);
      }
      if (typeof val !== 'string') {
        return typeof params === 'string' ? params : key;
      }
      return interpolate(val, params);
    },
    [lang]
  );

  const getLocalizedName = useCallback(
    (item) => getLocalizedNameForLang(item, lang),
    [lang]
  );

  const getLocalizedDescription = useCallback(
    (item) => getLocalizedDescriptionForLang(item, lang),
    [lang]
  );

  const translateCategory = useCallback(
    (name) => translateCategoryForLang(name, lang),
    [lang]
  );

  const translateStorageLocation = useCallback(
    (loc) => translateStorageLocationForLang(loc, lang),
    [lang]
  );

  const translateAllergen = useCallback(
    (id, short = false) => translateAllergenForLang(id, lang, short),
    [lang]
  );

  const value = useMemo(
    () => ({
      lang,
      isJa: lang === 'ja',
      setLang,
      toggleLang,
      t,
      getLocalizedName,
      getLocalizedDescription,
      translateCategory,
      translateStorageLocation,
      translateAllergen,
    }),
    [
      lang,
      setLang,
      toggleLang,
      t,
      getLocalizedName,
      getLocalizedDescription,
      translateCategory,
      translateStorageLocation,
      translateAllergen,
    ]
  );

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export function useLanguage() {
  const ctx = useContext(LanguageContext);
  if (!ctx) {
    // Respaldo seguro si un componente se renderiza fuera del Provider
    return {
      lang: 'es',
      isJa: false,
      setLang: () => {},
      toggleLang: () => {},
      t: (key, params) => {
        const val = resolvePath(es, key);
        if (typeof val !== 'string') return typeof params === 'string' ? params : key;
        return interpolate(val, params);
      },
      getLocalizedName: (item) => getLocalizedNameForLang(item, 'es'),
      getLocalizedDescription: (item) => getLocalizedDescriptionForLang(item, 'es'),
      translateCategory: (name) => name || '',
      translateStorageLocation: (loc) => loc || '',
      translateAllergen: (id, short = false) => translateAllergenForLang(id, 'es', short),
    };
  }
  return ctx;
}
