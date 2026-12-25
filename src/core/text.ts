// Texto para búsqueda (ARCHITECTURE.md 2.1): minúsculas, sin tildes, espacios colapsados.
// "cafe" encuentra "Café" porque transactions.search_text se guarda con normalizeSearch.

/** Minúsculas, sin marcas diacríticas (ñ → n), espacios colapsados y recortados. */
export function normalizeSearch(input: string): string {
  // Camino rápido para cadenas ASCII puras (evita normalize('NFD') y regex Unicode en cada movimiento).
  let ascii = true;
  for (let i = 0; i < input.length; i++) {
    if (input.charCodeAt(i) > 0x7f) {
      ascii = false;
      break;
    }
  }
  const base = ascii ? input.toLowerCase() : input.normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase();
  return base.replace(/\s+/g, ' ').trim();
}

/** Valor de transactions.search_text: descripción + notas normalizadas. */
export function buildSearchText(description: string, notes: string): string {
  return normalizeSearch(`${description} ${notes}`);
}

/** Palabras normalizadas de una búsqueda (cada una debe aparecer: AND). */
export function searchTerms(input: string): string[] {
  const normalized = normalizeSearch(input);
  return normalized === '' ? [] : normalized.split(' ');
}

/** Escapa % _ y \ para usar con `LIKE ? ESCAPE '\'`. */
export function escapeLike(input: string): string {
  return input.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/** Distancia de Levenshtein (similarOptions, F-35). Pensada para etiquetas cortas. */
export function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const curr = [i];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr.push(Math.min((prev[j] ?? 0) + 1, (curr[j - 1] ?? 0) + 1, (prev[j - 1] ?? 0) + cost));
    }
    prev = curr;
  }
  return prev[b.length] ?? 0;
}

/** Sin caracteres invisibles ni de control, ni las marcas ⟦ ⟧ de lo que escribió alguien; los saltos y espacios, uno solo. */
export const cleanText = (text: string): string =>
  text
    .normalize('NFC')
    .replace(/[⟦⟧]/gu, '')
    .replace(/[\p{C}\p{Z}\p{Default_Ignorable_Code_Point}]+/gu, ' ')
    .trim();
