import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { criarBanco } from '../src/db/conexao.js';
import { RepositorioDeNotificacoes } from '../src/dominio/repositorio.js';
import { criarUsuario, limparBanco } from './auxiliar.js';

const db = criarBanco(process.env.DATABASE_URL);
const repo = new RepositorioDeNotificacoes(db);

beforeEach(() => limparBanco(db));
afterAll(() => db.destroy());

function novaFor(usuarioId: number, chave: string) {
  return {
    usuarioId,
    tipo: 'boas_vindas',
    titulo: 'Oi',
    corpo: 'Bem-vindo',
    chaveIdempotencia: chave,
  };
}

describe('idempotência de notificação', () => {
  it('a primeira criação é nova', async () => {
    const usuario = await criarUsuario(db);

    const { notificacao, nova } = await repo.criarIdempotente(novaFor(usuario, 'k1'));

    expect(nova).toBe(true);
    expect(notificacao.id).toBeGreaterThan(0);
  });

  it('a segunda com a mesma chave devolve a existente sem duplicar', async () => {
    const usuario = await criarUsuario(db);

    const primeira = await repo.criarIdempotente(novaFor(usuario, 'k1'));
    const segunda = await repo.criarIdempotente(novaFor(usuario, 'k1'));

    expect(segunda.nova).toBe(false);
    expect(segunda.notificacao.id).toBe(primeira.notificacao.id);

    const total = await db
      .selectFrom('notificacoes')
      .select((eb) => eb.fn.countAll<number>().as('n'))
      .where('usuario_id', '=', usuario)
      .executeTakeFirstOrThrow();
    expect(Number(total.n)).toBe(1);
  });

  it('chamadas simultâneas com a mesma chave criam uma só', async () => {
    const usuario = await criarUsuario(db);

    // A corrida real: dez criações ao mesmo tempo. O índice único no banco é
    // quem garante que sobra exatamente uma.
    const resultados = await Promise.all(
      Array.from({ length: 10 }, () => repo.criarIdempotente(novaFor(usuario, 'corrida'))),
    );

    const ids = new Set(resultados.map((r) => r.notificacao.id));
    expect(ids.size).toBe(1);
    expect(resultados.filter((r) => r.nova)).toHaveLength(1);
  });

  it('a mesma chave para usuários diferentes são notificações distintas', async () => {
    const a = await criarUsuario(db);
    const b = await criarUsuario(db);

    const na = await repo.criarIdempotente(novaFor(a, 'mesma'));
    const nb = await repo.criarIdempotente(novaFor(b, 'mesma'));

    expect(na.nova).toBe(true);
    expect(nb.nova).toBe(true);
    expect(na.notificacao.id).not.toBe(nb.notificacao.id);
  });
});
