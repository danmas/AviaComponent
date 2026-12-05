/**
 * Один клиент на приложение. Сессию создаёт только каркас, не экран.
 */
import { createClient } from '../../../api-client/client.ts';

// Адрес API — всегда тот же origin, что и у экрана: 3477 и локально,
// и на сервере. В разработке Vite проксирует `/v1` на API (3478), в
// собранной версии API отдаёт тот же процесс. Отдельного адреса нет,
// поэтому перепутать порт негде.
const API_BASE = globalThis.location?.origin ?? 'http://127.0.0.1:3477';

export const client = createClient({ baseUrl: API_BASE });

