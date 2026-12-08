/**
 * Catálogo oficial de los 14 alérgenos de declaración obligatoria
 * Reglamento (UE) n.º 1169/2011
 */

export const ALLERGENS = [
  {
    id: 'gluten',
    label: 'Gluten',
    shortLabel: 'GLU',
    description: 'Cereales que contienen gluten (trigo, centeno, cebada, avena, espelta, kamut)',
    color: '#b45309',
    bg: '#fef3c7',
    border: '#fcd34d',
    keywords: ['gluten', 'trigo', 'cebada', 'centeno', 'avena', 'celiac', 'harina', 'pan', 'panko'],
  },
  {
    id: 'crustaceans',
    label: 'Crustáceos',
    shortLabel: 'CRU',
    description: 'Crustáceos y productos a base de crustáceos (gambas, langostinos, cangrejo)',
    color: '#c2410c',
    bg: '#ffedd5',
    border: '#fdba74',
    keywords: ['crustace', 'marisco', 'gamba', 'langostino', 'cangrejo', 'ebi', 'bogavante'],
  },
  {
    id: 'eggs',
    label: 'Huevos',
    shortLabel: 'HUE',
    description: 'Huevos y productos a base de huevo',
    color: '#a16207',
    bg: '#fef9c3',
    border: '#fde047',
    keywords: ['huevo', 'egg', 'mayonesa', 'tamago', 'clara', 'yema'],
  },
  {
    id: 'fish',
    label: 'Pescado',
    shortLabel: 'PES',
    description: 'Pescado y productos a base de pescado (incluido dashi/bonito y huevas)',
    color: '#0369a1',
    bg: '#e0f2fe',
    border: '#7dd3fc',
    keywords: ['pescado', 'fish', 'atun', 'salmon', 'corvina', 'bonito', 'dashi', 'surimi', 'ikura', 'masago'],
  },
  {
    id: 'peanuts',
    label: 'Cacahuetes',
    shortLabel: 'CAC',
    description: 'Cacahuetes y productos a base de cacahuetes',
    color: '#92400e',
    bg: '#fef3c7',
    border: '#f59e0b',
    keywords: ['cacahuete', 'mani', 'peanut'],
  },
  {
    id: 'soy',
    label: 'Soja',
    shortLabel: 'SOJ',
    description: 'Soja y productos a base de soja (salsa de soja, tofu, miso, edamame, natto)',
    color: '#4d7c0f',
    bg: '#ecfccb',
    border: '#bef264',
    keywords: ['soja', 'soy', 'tofu', 'miso', 'edamame', 'natto', 'tamari'],
  },
  {
    id: 'milk',
    label: 'Lácteos',
    shortLabel: 'LAC',
    description: 'Leche y sus derivados (incluida la lactosa, mantequilla y quesos)',
    color: '#1d4ed8',
    bg: '#dbeafe',
    border: '#93c5fd',
    keywords: ['lacte', 'lactosa', 'leche', 'queso', 'mantequilla', 'nata', 'milk', 'dairy'],
  },
  {
    id: 'tree_nuts',
    label: 'Frutos de cáscara',
    shortLabel: 'FCA',
    description: 'Almendras, avellanas, nueces, anacardos, pacanas, pistachos, macadamia',
    color: '#7c2d12',
    bg: '#ffedd5',
    border: '#fb923c',
    keywords: ['fruto seco', 'frutos secos', 'cascara', 'nuez', 'nueces', 'almendra', 'avellana', 'pistacho', 'anacardo', 'nut'],
  },
  {
    id: 'celery',
    label: 'Apio',
    shortLabel: 'API',
    description: 'Apio y productos derivados',
    color: '#15803d',
    bg: '#dcfce7',
    border: '#86efac',
    keywords: ['apio', 'celery'],
  },
  {
    id: 'mustard',
    label: 'Mostaza',
    shortLabel: 'MOS',
    description: 'Mostaza y productos derivados',
    color: '#a16207',
    bg: '#fef9c3',
    border: '#facc15',
    keywords: ['mostaza', 'mustard', 'karashi'],
  },
  {
    id: 'sesame',
    label: 'Sésamo',
    shortLabel: 'SES',
    description: 'Granos de sésamo y productos a base de granos de sésamo (aceite, gomasio, furikake)',
    color: '#854d0e',
    bg: '#fef3c7',
    border: '#fbbf24',
    keywords: ['sesamo', 'ajonjoli', 'sesame', 'goma'],
  },
  {
    id: 'sulphites',
    label: 'Sulfitos',
    shortLabel: 'SUL',
    description: 'Dióxido de azufre y sulfitos en concentraciones > 10 mg/kg o 10 mg/L',
    color: '#6b21a8',
    bg: '#f3e8ff',
    border: '#d8b4fe',
    keywords: ['sulfito', 'sulfit', 'azufre'],
  },
  {
    id: 'lupin',
    label: 'Altramuces',
    shortLabel: 'ALT',
    description: 'Altramuces y productos a base de altramuces',
    color: '#be185d',
    bg: '#fce7f3',
    border: '#f9a8d4',
    keywords: ['altramuz', 'altramuces', 'lupin'],
  },
  {
    id: 'molluscs',
    label: 'Moluscos',
    shortLabel: 'MOL',
    description: 'Moluscos y productos a base de moluscos (pulpo, calamar, sepia, mejillón, ostra)',
    color: '#0e7490',
    bg: '#cffafe',
    border: '#67e8f9',
    keywords: ['molusco', 'pulpo', 'calamar', 'sepia', 'mejillon', 'almeja', 'ostra', 'mollusc'],
  },
];

export const ALLERGEN_MAP = Object.fromEntries(ALLERGENS.map((a) => [a.id, a]));
export const ALLERGEN_ORDER = Object.fromEntries(ALLERGENS.map((a, idx) => [a.id, idx]));

export function getAllergenMeta(id) {
  return ALLERGEN_MAP[id] || null;
}

export function normalizeAllergenList(arr) {
  if (!Array.isArray(arr)) return [];
  const valid = new Set();
  for (const item of arr) {
    const clean = typeof item === 'string' ? item.toLowerCase().trim() : '';
    if (clean && ALLERGEN_MAP[clean]) {
      valid.add(clean);
    }
  }
  return Array.from(valid).sort((a, b) => ALLERGEN_ORDER[a] - ALLERGEN_ORDER[b]);
}

export function formatAllergensLabel(arr) {
  const list = normalizeAllergenList(arr);
  if (list.length === 0) return '';
  return list.map((id) => ALLERGEN_MAP[id].label).join(', ');
}

/**
 * Calcula en tiempo real los alérgenos heredados, trazabilidad de origen y efectivos
 * de una receta en edición antes de guardarla en Supabase.
 */
export function computeRecipeAllergens({
  items = [],
  ingredientsById = {},
  recipesById = {},
  added = [],
  removed = [],
}) {
  const inheritedSet = new Set();
  const origins = {}; // { [allergenId]: Set<string> }

  for (const item of items || []) {
    let sourceAllergens = [];
    if (Array.isArray(item.allergens) && item.allergens.length > 0) {
      sourceAllergens = item.allergens;
    } else if (item.type === 'ingredient' && item.id && ingredientsById[item.id]) {
      sourceAllergens = ingredientsById[item.id].allergens || [];
    } else if (item.type === 'recipe' && item.id && recipesById[item.id]) {
      sourceAllergens = recipesById[item.id].allergens || [];
    }

    for (const rawCode of sourceAllergens) {
      const code = typeof rawCode === 'string' ? rawCode.toLowerCase().trim() : '';
      if (!ALLERGEN_MAP[code]) continue;
      inheritedSet.add(code);
      if (!origins[code]) origins[code] = new Set();
      if (item.name) origins[code].add(item.name.trim());
    }
  }

  const inherited = normalizeAllergenList(Array.from(inheritedSet));
  const cleanAdded = normalizeAllergenList(added);
  const cleanRemoved = normalizeAllergenList(removed);
  const removedSet = new Set(cleanRemoved);

  const effectiveSet = new Set([...inherited, ...cleanAdded]);
  for (const r of removedSet) {
    effectiveSet.delete(r);
  }
  const effective = normalizeAllergenList(Array.from(effectiveSet));

  const originsList = {};
  for (const [k, v] of Object.entries(origins)) {
    originsList[k] = Array.from(v);
  }

  return {
    inherited,
    added: cleanAdded,
    removed: cleanRemoved,
    effective,
    origins: originsList,
  };
}

/**
 * Extrae posibles códigos UE 1169/2011 a partir de texto libre de alergias de clientes CRM
 */
export function matchCustomerAllergens(freeText) {
  if (!freeText || typeof freeText !== 'string') return [];
  const norm = freeText
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

  const matched = [];
  for (const allergen of ALLERGENS) {
    if (allergen.keywords.some((kw) => norm.includes(kw))) {
      matched.push(allergen.id);
    }
  }
  return matched;
}
