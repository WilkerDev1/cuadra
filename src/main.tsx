import './ui/styles.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { boot, type BootState } from './app/boot';
import { startNative } from './app/native';
import { registerServiceWorker } from './app/pwa';
import { BootView } from './app/shell/BootView';
import { preloadApp } from './app/shell/loadApp';
import { receiveSharedText } from './app/state/sharedText';
import { useUiStore } from './app/state/uiStore';

// Lo primero: lo compartido desde otra app sale de la dirección antes de que nada más la lea.
receiveSharedText();

// Instalar el service worker descarga unos 3 MB que, en la primera visita, competían con la app por la red del
// teléfono: espera a que se vea el saldo. Pero se registra pase lo que pase con la base: si una versión publicada no
// logra abrirla (error, otra pestaña), el aviso de versión nueva debe poder llegar para salir de la versión rota.
const AFTER_READY_MS = 5_000;
const NEVER_READY_MS = 15_000;
let registered = false;
function registerOnce(): void {
  if (registered) return;
  registered = true;
  void registerServiceWorker();
}

const container = document.getElementById('root');
if (container === null) throw new Error('Falta #root en index.html');
const root = createRoot(container);

// En la compilación la hoja va al final de <body> (vite.config) para que la marca se pinte sin esperarla. Un motor que no
// detenga los módulos por ella montaría la app en crudo: hasta que cargue (o falle) queda la marca.
const styled = Promise.all(
  [...document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')]
    .filter((link) => link.sheet === null)
    .map(
      (link) =>
        new Promise((done) => {
          link.addEventListener('load', done);
          link.addEventListener('error', done);
          setTimeout(done, NEVER_READY_MS); // falló antes de poder escucharlo
        }),
    ),
);

function render(state: BootState): void {
  void styled.then(() =>
    root.render(
      <StrictMode>
        <BootView state={state} />
      </StrictMode>,
    ),
  );
  if (state.status === 'error') console.error('[cuadra] no se pudo abrir el libro', state.error);
  // Con el libro abierto se deja terminar la primera pantalla; en cualquier otra (error, otra pestaña), ya.
  if (state.status === 'ready') setTimeout(registerOnce, AFTER_READY_MS);
  else if (state.status !== 'loading') registerOnce();
}

// Un arranque que no llega a ningún estado (la base no responde) tampoco se queda sin service worker.
setTimeout(registerOnce, NEVER_READY_MS);
void startNative();

// boot() vive fuera de React: el candado entre pestañas no debe pedirse dos veces (StrictMode).
void boot({
  onState: render,
  onPersistError: () => useUiStore.getState().pushToast({ message: 'common.storage.persistError' }),
});

// El bloque de la app y el de la ruta inicial se piden ya, en paralelo con la apertura de la base.
preloadApp();
