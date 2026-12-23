// Tope de lectura: de sobra para una lista larga y acotado para que pegar un libro entero no congele la pantalla.
// En un archivo sin dependencias porque el arranque (src/app/state/sharedText.ts) lo usa antes de cargar lo demás.
export const MAX_TEXT = 20_000;
export const MAX_ENTRIES = 300;
