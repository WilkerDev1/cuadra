// La versión se escribe en cinco sitios: si uno se queda atrás, el instalador, el respaldo y «Acerca de» dicen cosas distintas.
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { APP_VERSION } from '../core/services/backup';

const read = (path: string) => readFileSync(path, 'utf8');
const { version } = JSON.parse(read('package.json')) as { version: string };

it('la app, el núcleo y las dos piezas de Rust dicen la misma versión', () => {
  const manifest = (path: string) => /^version = "(.+)"$/m.exec(read(path))?.[1];
  const locked = (name: string) => new RegExp(`name = "${name}"\\nversion = "(.+)"`).exec(read('src-tauri/Cargo.lock'))?.[1];
  expect({
    core: APP_VERSION, app: manifest('src-tauri/Cargo.toml'), bridge: manifest('src-tauri/puente/Cargo.toml'),
    lockedApp: locked('cuadra'), lockedBridge: locked('cuadra-puente'),
  }).toEqual({ core: version, app: version, bridge: version, lockedApp: version, lockedBridge: version });
});
