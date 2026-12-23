import { absolute, APP } from '../lib/site';

const address = new URL(absolute(APP === null ? '' : 'app/'));
export const appAddress = (address.host + address.pathname).replace(/\/$/, '');

/** Instalar en cada aparato: qué se toca en el navegador, qué se abre y cómo se dice. */
export interface Way {
  id: string;
  label: string;
  /** Lo que sale al tocar, sin la opción que hay que elegir. `null`: un cuadro con el nombre de la app. */
  menu: readonly string[] | null;
  pick: string;
  /** Trazo del icono que se toca. */
  icon: string;
  steps: readonly [string, string];
  note: string | null;
}

export const ways: readonly Way[] = [
  {
    id: 'computadora', label: 'Computadora', steps: ['Ábrela en Chrome o Edge.', 'Pulsa el icono que está junto a la dirección.'],
    menu: null, pick: 'Instalar', icon: 'M4 5h16v11H4zM8 20h8M12 8v5m-2.5-2.5L12 13l2.5-2.5', note: null,
  },
  {
    id: 'android', label: 'Android', steps: ['Ábrela en Chrome.', 'Toca el menú de los tres puntos.'],
    menu: ['Nueva pestaña', 'Historial', 'Descargas'], pick: 'Instalar app', icon: 'M12 5v.01M12 12v.01M12 19v.01', note: 'En algunos teléfonos dice Agregar a la pantalla principal.',
  },
  {
    id: 'iphone', label: 'iPhone', steps: ['Ábrela en Safari.', 'Toca Compartir.'],
    menu: ['Copiar', 'Agregar a favoritos'], pick: 'Agregar a inicio', icon: 'M12 15V3m-3.5 3.5L12 3l3.5 3.5M7 10H5v11h14V10h-2', note: 'En iPhone todavía no se ha probado.',
  },
];
