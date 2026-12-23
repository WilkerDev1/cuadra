import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    setupFiles: ['src/test/setup.ts'],
    // Muchas pruebas abren una base SQLite o recorren miles de casos al azar. Con otras tareas en la máquina pasan de los
    // 5 s por defecto sin estar colgadas.
    testTimeout: 30_000,
    hookTimeout: 30_000,
    // Las pruebas de rendimiento (*.perf.test.ts) miden tiempo de procesador (src/test/cpu.ts) y corren en su propio
    // grupo, DESPUÉS del resto, para que la carga de la máquina no falsee la medida.
    projects: [
      { extends: true, test: { name: 'unit', include: ['src/**/*.test.ts'], exclude: ['src/**/*.perf.test.ts'] } },
      { extends: true, test: { name: 'perf', include: ['src/**/*.perf.test.ts'], sequence: { groupOrder: 1 } } },
    ],
  },
});
