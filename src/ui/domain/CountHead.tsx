import type { ReactNode } from 'react';

export interface CountHeadProps {
  /** Cuántas quedan. */
  n: number;
  /** Lo que se hace con ellas: «por mirar», «por contestar». */
  label: string;
  /** Nombre de la zona para el lector. */
  name: string;
  /** Lo que acompaña a la cifra: fichas para quedarse con una clase. */
  children?: ReactNode;
}

/** La cifra de una pantalla que se vacía resolviendo: cuántas cosas quedan. No es dinero: para eso, `HeroAmount`. */
export function CountHead({ n, label, name, children }: CountHeadProps) {
  return (
    <section className="ui-counthead" aria-label={name}>
      <p className="ui-counthead__count">
        <strong>{n}</strong> <span>{label}</span>
      </p>
      {children}
    </section>
  );
}
