import { beforeAll } from 'vitest';

import { migrar } from '../src/db/migrar.js';

// O env do banco de teste vem de vitest.config.ts (test.env), aplicado antes de
// qualquer módulo carregar. Aqui só garanto o esquema, uma vez.
beforeAll(async () => {
  await migrar(process.env.DATABASE_URL);
});
