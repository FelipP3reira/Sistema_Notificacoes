import { afterAll, describe, expect, it } from 'vitest';

import { criarBanco } from '../src/db/conexao.js';

const db = criarBanco(process.env.DATABASE_URL);

afterAll(async () => {
  await db.destroy();
});

describe('esquema e migração', () => {
  it('grava e lê um usuário com o esquema tipado', async () => {
    const email = `teste-${Date.now()}@ex.com`;
    const inserido = await db
      .insertInto('usuarios')
      .values({ email })
      .returning(['id', 'email'])
      .executeTakeFirstOrThrow();

    expect(inserido.email).toBe(email);
    expect(typeof inserido.id).toBe('number');

    await db.deleteFrom('usuarios').where('id', '=', inserido.id).execute();
  });

  it('a chave de idempotência é única por usuário', async () => {
    const usuario = await db
      .insertInto('usuarios')
      .values({ email: `idem-${Date.now()}@ex.com` })
      .returning('id')
      .executeTakeFirstOrThrow();

    const base = {
      usuario_id: usuario.id,
      tipo: 'boas_vindas',
      titulo: 'Oi',
      corpo: 'Bem-vindo',
      chave_idempotencia: 'chave-repetida',
    };

    await db.insertInto('notificacoes').values(base).execute();

    // A segunda inserção com a mesma chave para o mesmo usuário tem que falhar.
    await expect(db.insertInto('notificacoes').values(base).execute()).rejects.toThrow();

    await db.deleteFrom('usuarios').where('id', '=', usuario.id).execute();
  });
});
