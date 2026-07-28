import { Kysely, PostgresDialect } from 'kysely';
import pg from 'pg';

import { config } from '../config.js';
import type { BancoDeDados } from './esquema.js';

// pg devolve BIGINT/NUMERIC como string por padrão para não perder precisão.
// Os ids aqui cabem num number com folga, então trago como number para o tipo
// bater com o esquema (Generated<number>).
pg.types.setTypeParser(pg.types.builtins.INT8, (valor) => Number(valor));

export function criarBanco(url: string = config.databaseUrl): Kysely<BancoDeDados> {
  return new Kysely<BancoDeDados>({
    dialect: new PostgresDialect({
      pool: new pg.Pool({ connectionString: url }),
    }),
  });
}

export const db = criarBanco();
