/**
 * Запуск сервера для UI в разработке: тот же сервер, но на отдельном порту.
 *
 * Почему отдельный порт: в разработке 3477 занят Vite — на нём открыт экран.
 * API садится рядом на 3478, а Vite проксирует `/v1` на него. В браузере
 * всегда один адрес `http://127.0.0.1:3477`, кросс-доменного запроса нет,
 * и список разрешённых источников не нужен.
 *
 * В собранной версии (`api:dist`) экран и API живут на 3477 вместе.
 */
import { startApi, portFromEnv, DEV_PROXY_PORT } from './server.ts';

async function main(): Promise<void> {
  const port = portFromEnv(process.env, DEV_PROXY_PORT);
  // Источники не нужны: запросы идут через прокси Vite с того же адреса.
  const app = await startApi({ port, cors: { origins: [] } });
  const address = app.server.address();
  const shown = typeof address === 'object' && address !== null ? address.port : port;
  process.stdout.write(`API для разработки: http://127.0.0.1:${shown}/v1\n`);
  process.stdout.write(`Экран: http://127.0.0.1:${port === DEV_PROXY_PORT ? 3477 : port}/ (Vite проксирует /v1 сюда)\n`);
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`${message}\n`);
  process.exit(1);
});
