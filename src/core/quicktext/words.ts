// Números escritos con palabras: «mil quinientos», «treinta y cinco mil», «dos millones».

const SMALL: Record<string, number> = {
  un: 1, uno: 1, una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10, once: 11, doce: 12, trece: 13,
  catorce: 14, quince: 15, dieciseis: 16, diecisiete: 17, dieciocho: 18, diecinueve: 19, veinte: 20, veintiun: 21, veintiuno: 21, veintiuna: 21,
  veintidos: 22, veintitres: 23, veinticuatro: 24, veinticinco: 25, veintiseis: 26, veintisiete: 27, veintiocho: 28, veintinueve: 29, treinta: 30,
  cuarenta: 40, cincuenta: 50, sesenta: 60, setenta: 70, ochenta: 80, noventa: 90, cien: 100, ciento: 100, doscientos: 200, trescientos: 300,
  cuatrocientos: 400, quinientos: 500, seiscientos: 600, setecientos: 700, ochocientos: 800, novecientos: 900,
};
for (const w of ['doscientos', 'trescientos', 'cuatrocientos', 'quinientos', 'seiscientos', 'setecientos', 'ochocientos', 'novecientos']) {
  SMALL[w.replace(/os$/, 'as')] = SMALL[w]!;
}

const WORD = `(?:${[...Object.keys(SMALL), 'mil', 'millones', 'millon'].sort((a, b) => b.length - a.length).join('|')})`;
/** Una serie de palabras de número (sobre texto plegado). */
export const NUMBER_WORDS = `${WORD}(?:\\s+(?:y\\s+)?${WORD})*(?![a-z0-9])`;

/** Valor entero de la serie, o `null` si no forma un número («dos tres»). */
export function readWords(run: string): number | null {
  let total = 0;
  let current = 0;
  let sawThousand = false;
  let sawMillion = false;
  for (const w of run.split(/\s+/)) {
    if (w === 'y') continue;
    if (w === 'mil') {
      if (sawThousand) return null;
      sawThousand = true;
      total += (current === 0 ? 1 : current) * 1_000;
      current = 0;
      continue;
    }
    if (w === 'millon' || w === 'millones') {
      if (sawMillion || total + current === 0) return null;
      sawMillion = true;
      sawThousand = false;
      total = (total + current) * 1_000_000;
      current = 0;
      continue;
    }
    const v = SMALL[w];
    if (v === undefined) return null;
    if (v >= 100 ? current !== 0 : v >= 10 ? current % 100 !== 0 : current % 10 !== 0 || current % 100 === 10) return null;
    current += v;
  }
  return total + current;
}
