import type { Kysely } from 'kysely';

import type { BancoDeDados } from '../src/db/esquema.js';

// Zera as tabelas na ordem certa (as FKs cascateiam a partir de usuarios) para
// cada teste partir de um estado conhecido.
export async function limparBanco(db: Kysely<BancoDeDados>): Promise<void> {
  await db.deleteFrom('usuarios').execute();
}

export async function criarUsuario(db: Kysely<BancoDeDados>, email?: string): Promise<number> {
  const linha = await db
    .insertInto('usuarios')
    .values({ email: email ?? `u-${Date.now()}-${Math.random()}@ex.com` })
    .returning('id')
    .executeTakeFirstOrThrow();
  return linha.id;
}
