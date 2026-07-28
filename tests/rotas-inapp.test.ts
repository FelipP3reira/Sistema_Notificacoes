import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { CanalInApp } from '../src/canais/inApp.js';
import { criarBanco } from '../src/db/conexao.js';
import { RepositorioDeNotificacoes } from '../src/dominio/repositorio.js';
import { criarServidor } from '../src/servidor.js';
import { criarUsuario, limparBanco } from './auxiliar.js';

const db = criarBanco(process.env.DATABASE_URL);
const repo = new RepositorioDeNotificacoes(db);
const canal = new CanalInApp(db);

beforeEach(() => limparBanco(db));
afterAll(() => db.destroy());

async function entregar(usuarioId: number, chave: string) {
  const { notificacao } = await repo.criarIdempotente({
    usuarioId,
    tipo: 'aviso',
    titulo: 'Oi',
    corpo: 'c',
    chaveIdempotencia: chave,
  });
  await canal.enviar({ entregaId: 1, notificacao, destino: 'in_app' });
}

describe('rotas da caixa in-app', () => {
  it('GET /inapp lista os itens e a contagem de não lidas', async () => {
    const usuario = await criarUsuario(db);
    await entregar(usuario, 'a');
    const app = criarServidor();

    const resposta = await app.inject({
      method: 'GET',
      url: '/inapp',
      headers: { 'x-usuario-id': String(usuario) },
    });

    expect(resposta.statusCode).toBe(200);
    const corpo = resposta.json();
    expect(corpo.itens).toHaveLength(1);
    expect(corpo.naoLidas).toBe(1);
    await app.close();
  });

  it('sem o header X-Usuario-Id devolve 400', async () => {
    const app = criarServidor();
    const resposta = await app.inject({ method: 'GET', url: '/inapp' });

    expect(resposta.statusCode).toBe(400);
    expect(resposta.json()).toMatchObject({ erro: {} });
    await app.close();
  });

  it('PATCH marca como lida e zera a contagem', async () => {
    const usuario = await criarUsuario(db);
    await entregar(usuario, 'a');
    const app = criarServidor();
    const cabecalho = { 'x-usuario-id': String(usuario) };

    const lista = (await app.inject({ method: 'GET', url: '/inapp', headers: cabecalho })).json();
    const itemId = lista.itens[0]!.id;

    const patch = await app.inject({
      method: 'PATCH',
      url: `/inapp/${itemId}/lida`,
      headers: cabecalho,
    });
    expect(patch.json()).toEqual({ marcada: true });

    const depois = (await app.inject({ method: 'GET', url: '/inapp', headers: cabecalho })).json();
    expect(depois.naoLidas).toBe(0);
    await app.close();
  });
});
