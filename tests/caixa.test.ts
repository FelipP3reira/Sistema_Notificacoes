import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { CanalInApp } from '../src/canais/inApp.js';
import { criarBanco } from '../src/db/conexao.js';
import { CaixaDeEntrada } from '../src/dominio/caixa.js';
import { RepositorioDeNotificacoes } from '../src/dominio/repositorio.js';
import { criarUsuario, limparBanco } from './auxiliar.js';

const db = criarBanco(process.env.DATABASE_URL);
const repo = new RepositorioDeNotificacoes(db);
const caixa = new CaixaDeEntrada(db);
const canal = new CanalInApp(db);

beforeEach(() => limparBanco(db));
afterAll(() => db.destroy());

async function entregar(usuarioId: number, chave: string, titulo = 'Oi') {
  const { notificacao } = await repo.criarIdempotente({
    usuarioId,
    tipo: 'aviso',
    titulo,
    corpo: 'c',
    chaveIdempotencia: chave,
  });
  await canal.enviar({ entregaId: 1, notificacao, destino: 'in_app' });
  return notificacao.id;
}

describe('caixa de entrada in-app', () => {
  it('lista as notificações mais recentes primeiro', async () => {
    const usuario = await criarUsuario(db);
    await entregar(usuario, 'a', 'Primeira');
    await entregar(usuario, 'b', 'Segunda');

    const { itens } = { itens: await caixa.listar(usuario) };
    expect(itens.map((i) => i.titulo)).toEqual(['Segunda', 'Primeira']);
    expect(itens.every((i) => !i.lida)).toBe(true);
  });

  it('conta as não lidas', async () => {
    const usuario = await criarUsuario(db);
    await entregar(usuario, 'a');
    await entregar(usuario, 'b');

    expect(await caixa.naoLidas(usuario)).toBe(2);
  });

  it('marcar como lida é idempotente e só a primeira vez conta', async () => {
    const usuario = await criarUsuario(db);
    await entregar(usuario, 'a');
    const item = (await caixa.listar(usuario))[0]!;

    expect(await caixa.marcarLida(usuario, item.id)).toBe(true);
    // A segunda chamada não marca de novo (preserva a data da primeira leitura).
    expect(await caixa.marcarLida(usuario, item.id)).toBe(false);
    expect(await caixa.naoLidas(usuario)).toBe(0);
  });

  it('não marca item de outro usuário', async () => {
    const dono = await criarUsuario(db);
    const outro = await criarUsuario(db);
    await entregar(dono, 'a');
    const item = (await caixa.listar(dono))[0]!;

    expect(await caixa.marcarLida(outro, item.id)).toBe(false);
    expect(await caixa.naoLidas(dono)).toBe(1);
  });

  it('marca todas de uma vez', async () => {
    const usuario = await criarUsuario(db);
    await entregar(usuario, 'a');
    await entregar(usuario, 'b');

    expect(await caixa.marcarTodasLidas(usuario)).toBe(2);
    expect(await caixa.naoLidas(usuario)).toBe(0);
  });
});
