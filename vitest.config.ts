import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Aplicado antes de qualquer módulo carregar — a config lê o env no import,
    // então precisa estar de pé antes disso. Banco separado, para a suíte nunca
    // tocar no de trabalho.
    env: {
      AMBIENTE: 'teste',
      DATABASE_URL: 'postgres://notificacoes:notificacoes@localhost:5439/notificacoes_teste',
      REDIS_URL: 'redis://localhost:6384',
    },
    // Os testes de integração compartilham o mesmo banco: rodá-los em paralelo
    // embaralharia o estado. Serial é mais lento e mais honesto.
    fileParallelism: false,
    setupFiles: ['tests/preparar.ts'],
    include: ['tests/**/*.test.ts'],
  },
});
