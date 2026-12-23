// Textos de ejemplo para la hoja. Todo inventado: ni el banco ni la farmacia existen.
export const FIRST = 'pagué 1,500 de luz ayer con la tarjeta';

export interface Sample {
  id: 'chat' | 'lista' | 'aviso';
  label: string;
  text: string;
}

export const SAMPLES: readonly Sample[] = [
  { id: 'chat', label: 'Pegar un mensaje', text: 'cobré dos mil quinientos de la clase' },
  { id: 'lista', label: 'Pegar una lista', text: 'Ayer:\nhielo 350\nfundas 180\nvendí 2,400 de queso' },
  {
    id: 'aviso', label: 'Pegar un aviso del banco',
    text: 'Consumo aprobado por RD$1,250.00 en FARMACIA EL SOL con tu tarjeta *4821. Disponible RD$18,400.00',
  },
];
