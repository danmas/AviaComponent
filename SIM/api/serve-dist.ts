/**
 * Сервер для проверки собранного экрана: отдаёт `ui/dist` и API на одном порту.
 * Нужен, чтобы экран можно было открыть без Vite-процесса и без списка источников:
 * страница и API живут на одном хосте, кросс-доменного запроса нет.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { portFromEnv, startApi } from './server.ts';
import { parseOrigins } from './cors.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DIST = process.env['SIM_UI_DIST']
  ? path.resolve(process.env['SIM_UI_DIST'])
  : path.resolve(HERE, '..', '..', 'FactSymUILocal', 'dist');

async function main(): Promise<void> {
  const port = portFromEnv();
  // Хост: по умолчанию только локальный. Для размещения на сервере задаётся
  // SIM_API_HOST — иначе снаружи экран не открыть.
  const host = process.env['SIM_API_HOST'] ?? '127.0.0.1';
  const origins = process.env['SIM_API_ORIGINS'];
  const app = await startApi({
    port,
    host,
    cors: origins === undefined ? { origins: [] } : parseOrigins(origins),
    statics: { root: DIST },
  });
  process.stdout.write(`Экран (${DIST}) и API: http://${host}:${port}/\n`);
  void app;
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`${message}\n`);
  process.exit(1);
});
