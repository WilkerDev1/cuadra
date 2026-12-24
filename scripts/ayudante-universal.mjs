// Al compilar para los dos tipos de Mac a la vez, Tauri une las dos versiones de la ventana pero no las del ayudante
// (`cuadra`, el de la terminal y las IA), y el paquete no se arma. Aquí se unen. Lo llama tauri.macos.conf.json.
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

if (process.env.TAURI_ENV_TARGET_TRIPLE === 'universal-apple-darwin') {
  const target = join(import.meta.dirname, '../src-tauri/target');
  const profile = process.env.TAURI_ENV_DEBUG === 'true' ? 'debug' : 'release';
  const built = (arch) => join(target, arch, profile, 'cuadra');
  const both = built('universal-apple-darwin');
  execFileSync('lipo', ['-create', built('aarch64-apple-darwin'), built('x86_64-apple-darwin'), '-output', both], { stdio: 'inherit' });
  // La ventana se firma antes que él, y `codesign` no la acepta si lo de al lado no lleva firma. Vale la que no es de nadie.
  execFileSync('codesign', ['--force', '--sign', '-', both], { stdio: 'inherit' });
}
