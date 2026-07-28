import type { Kysely } from 'kysely';

import type { BancoDeDados } from '../db/esquema.js';

// O que as rotas precisam para trabalhar, injetado na montagem do servidor.
export interface Dependencias {
  db: Kysely<BancoDeDados>;
}
