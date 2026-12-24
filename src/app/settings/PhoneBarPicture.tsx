// El teléfono en pequeño, con cada disposición de la barra: dónde van las pestañas, los cuatro sitios y «Anotar».
// Sin su CSS (settings.css, que ya trae quien lo pinta): esto lo importan los descriptores, que cargan con la app.
import type { ReactNode } from 'react';

const SPOTS_CENTER = [12, 28, 60, 76];
const SPOTS_PILL = [15, 29, 43, 57];

/** Lo que comparten: el marco, el nombre del espacio, lo que se crea y dos filas de la página. */
function Phone({ here, bar }: { here: ReactNode; bar: ReactNode }) {
  return (
    <svg className="ajphonebar" viewBox="0 0 88 132" focusable="false">
      <rect className="ajphonebar__page" x="1" y="1" width="86" height="130" rx="13" />
      <rect className="ajphonebar__soft" x="8" y="9" width="34" height="9" rx="3" />
      <circle className="ajphonebar__ink" cx="77" cy="13.5" r="2.5" />
      {here}
      <rect className="ajphonebar__own" x="62" y="24" width="18" height="9" rx="4.5" />
      <rect className="ajphonebar__card" x="8" y="42" width="72" height="26" rx="6" />
      <rect className="ajphonebar__soft" x="14" y="50" width="30" height="4" rx="2" />
      <rect className="ajphonebar__soft" x="14" y="58" width="18" height="3" rx="1.5" />
      <rect className="ajphonebar__card" x="8" y="71" width="72" height="26" rx="6" />
      <rect className="ajphonebar__soft" x="14" y="79" width="24" height="4" rx="2" />
      <rect className="ajphonebar__soft" x="14" y="87" width="34" height="3" rx="1.5" />
      {bar}
      <rect className="ajphonebar__edge" x="1" y="1" width="86" height="130" rx="13" />
    </svg>
  );
}

const Plus = ({ x, y }: { x: number; y: number }) => <path className="ajphonebar__plus" d={`M${x - 3.5} ${y}h7M${x} ${y - 3.5}v7`} />;

/** «Al centro»: pestañas a la vista y «Anotar» en medio de los cuatro sitios. */
export function BarCenter() {
  return (
    <Phone
      here={
        <>
          <path className="ajphonebar__name" d="M9.5 28h11" />
          <path className="ajphonebar__line" d="M27 28h10M43 28h10" />
          <path className="ajphonebar__under" d="M9.5 33h11" />
        </>
      }
      bar={
        <>
          <path className="ajphonebar__bar" d="M1 109h86v9a13 13 0 0 1-13 13H14a13 13 0 0 1-13-13z" />
          {SPOTS_CENTER.map((x, i) => (
            <Spot key={x} x={x} y={119} on={i === 0} />
          ))}
          <rect className="ajphonebar__add" x="36" y="113" width="16" height="12" rx="6" />
          <Plus x={44} y={119} />
        </>
      }
    />
  );
}

/** «Pastilla»: el nombre en grande, los cuatro sitios juntos y «Anotar» al lado. */
export function BarPill() {
  return (
    <Phone
      here={
        <>
          <path className="ajphonebar__title" d="M11 27h22" />
          <path className="ajphonebar__line" d="M9.5 34h26" />
        </>
      }
      bar={
        <>
          <rect className="ajphonebar__card" x="6" y="107" width="60" height="17" rx="8.5" />
          {SPOTS_PILL.map((x, i) => (
            <Spot key={x} x={x} y={115.5} on={i === 0} />
          ))}
          <rect className="ajphonebar__add" x="68" y="107" width="14" height="17" rx="5" />
          <Plus x={75} y={115.5} />
        </>
      }
    />
  );
}

function Spot({ x, y, on }: { x: number; y: number; on: boolean }) {
  return (
    <>
      {on ? <rect className="ajphonebar__own" x={x - 6.5} y={y - 4.5} width="13" height="9" rx="4.5" /> : null}
      <circle className="ajphonebar__ink" cx={x} cy={y} r="2.25" />
    </>
  );
}
