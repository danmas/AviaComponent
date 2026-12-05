import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * Порт один на всех: 3477 — и локально, и на сервере.
 *
 * В разработке на 3477 живёт Vite, а API садится рядом на 3478.
 * Vite проксирует `/v1` на него, поэтому в браузере адрес API — тот же
 * 3477, кросс-доменного запроса нет и список источников не нужен.
 * В собранной версии (`api:dist`) экран и API отдаёт один процесс на 3477.
 */
export default defineConfig({
  plugins: [react()],
  server: {
    port: 3477,
    strictPort: true,
    host: '127.0.0.1',
    proxy: {
      '/v1': {
        target: 'http://127.0.0.1:3478',
        changeOrigin: false,
      },
    },
  },
  // `vite preview` тоже на 3477: собранный экран проверяется на том же адресе.
  preview: {
    port: 3477,
    strictPort: true,
    host: '127.0.0.1',
    proxy: {
      '/v1': {
        target: 'http://127.0.0.1:3478',
        changeOrigin: false,
      },
    },
  },
});
