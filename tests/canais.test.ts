import { createHmac } from 'node:crypto';

import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { CanalEmail, TransporteFake } from '../src/canais/email.js';
import { CanalInApp } from '../src/canais/inApp.js';
import { RegistroDeCanais } from '../src/canais/registro.js';
import { type ClienteHttp, CanalWebhook } from '../src/canais/webhook.js';
import { criarBanco } from '../src/db/conexao.js';
import { ProcessadorDeEntrega } from '../src/dominio/entrega.js';
import { RepositorioDeNotificacoes } from '../src/dominio/repositorio.js';
import type { Notificacao, PayloadEntrega } from '../src/dominio/tipos.js';
import { criarUsuario, limparBanco } from './auxiliar.js';

const db = criarBanco(process.env.DATABASE_URL);
const repo = new RepositorioDeNotificacoes(db);

beforeEach(() => limparBanco(db));
afterAll(() => db.destroy());

const notificacaoFalsa: Notificacao = {
  id: 1,
  usuarioId: 1,
  tipo: 'aviso',
  titulo: 'Título',
  corpo: 'Corpo da mensagem',
  chaveIdempotencia: 'k',
  criadaEm: new Date(),
};

describe('canal in-app', () => {
  it('grava na caixa como não lida e avisa o publicador', async () => {
    const usuario = await criarUsuario(db);
    const { notificacao } = await repo.criarIdempotente({
      usuarioId: usuario,
      tipo: 'aviso',
      titulo: 'Oi',
      corpo: 'corpo',
      chaveIdempotencia: 'k1',
    });

    const avisos: number[] = [];
    const canal = new CanalInApp(db, {
      publicar: async (_u, id) => {
        avisos.push(id);
      },
    });
    await canal.enviar({ entregaId: 1, notificacao, destino: 'in_app' });

    const linha = await db
      .selectFrom('inapp')
      .selectAll()
      .where('notificacao_id', '=', notificacao.id)
      .executeTakeFirstOrThrow();
    expect(linha.lida_em).toBeNull();
    expect(avisos).toEqual([notificacao.id]);
  });
});

describe('canal e-mail', () => {
  it('entrega pelo transporte com assunto e corpo', async () => {
    const transporte = new TransporteFake();
    const canal = new CanalEmail(transporte);

    await canal.enviar({ entregaId: 1, notificacao: notificacaoFalsa, destino: 'ana@ex.com' });

    expect(transporte.enviados).toEqual([
      { para: 'ana@ex.com', assunto: 'Título', corpo: 'Corpo da mensagem' },
    ]);
  });
});

describe('canal webhook', () => {
  it('assina o corpo com HMAC e faz POST', async () => {
    let capturado: { url: string; headers: Record<string, string>; body: string } | null = null;
    const http: ClienteHttp = async (url, init) => {
      capturado = { url, headers: init.headers, body: init.body };
      return { status: 200 };
    };
    const canal = new CanalWebhook('segredo', http);

    await canal.enviar({
      entregaId: 1,
      notificacao: notificacaoFalsa,
      destino: 'https://parceiro.example/hook',
    });

    expect(capturado).not.toBeNull();
    const { headers, body } = capturado!;
    const esperada = createHmac('sha256', 'segredo').update(body).digest('hex');
    expect(headers['X-Assinatura']).toBe(`sha256=${esperada}`);
  });

  it('4xx é falha permanente, 5xx é temporária', async () => {
    const canal400 = new CanalWebhook('s', async () => ({ status: 400 }));
    const canal500 = new CanalWebhook('s', async () => ({ status: 503 }));
    const ctx = { entregaId: 1, notificacao: notificacaoFalsa, destino: 'https://x' };

    await expect(canal400.enviar(ctx)).rejects.toMatchObject({ permanente: true });
    await expect(canal500.enviar(ctx)).rejects.toMatchObject({ permanente: false });
  });
});

describe('processador de entrega', () => {
  async function montar(usuarioId: number) {
    const { notificacao } = await repo.criarIdempotente({
      usuarioId,
      tipo: 'aviso',
      titulo: 'Oi',
      corpo: 'corpo',
      chaveIdempotencia: `k-${Date.now()}-${Math.random()}`,
    });
    const entrega = await db
      .insertInto('entregas')
      .values({ notificacao_id: notificacao.id, canal: 'email' })
      .returning('id')
      .executeTakeFirstOrThrow();
    return { notificacao, entregaId: entrega.id };
  }

  it('entrega com sucesso marca a entrega como enviada', async () => {
    const usuario = await criarUsuario(db, 'dest@ex.com');
    const { notificacao, entregaId } = await montar(usuario);
    const transporte = new TransporteFake();
    const registro = new RegistroDeCanais().registrar(new CanalEmail(transporte));

    const processador = new ProcessadorDeEntrega(db, repo, registro, {
      resolver: async () => 'dest@ex.com',
    });
    const payload: PayloadEntrega = {
      entregaId,
      notificacaoId: notificacao.id,
      usuarioId: usuario,
      canal: 'email',
    };
    await processador.processar(payload);

    const entrega = await db
      .selectFrom('entregas')
      .selectAll()
      .where('id', '=', entregaId)
      .executeTakeFirstOrThrow();
    expect(entrega.estado).toBe('enviada');
    expect(transporte.enviados).toHaveLength(1);
  });

  it('falha temporária relança (para a fila re-tentar)', async () => {
    const usuario = await criarUsuario(db);
    const { notificacao, entregaId } = await montar(usuario);
    const registro = new RegistroDeCanais().registrar(new CanalEmail(new TransporteFake(1)));

    const processador = new ProcessadorDeEntrega(db, repo, registro, {
      resolver: async () => 'x@ex.com',
    });
    const payload: PayloadEntrega = {
      entregaId,
      notificacaoId: notificacao.id,
      usuarioId: usuario,
      canal: 'email',
    };

    await expect(processador.processar(payload)).rejects.toThrow();
  });

  it('falha permanente (4xx no webhook) não relança e marca falha', async () => {
    const usuario = await criarUsuario(db);
    const { notificacao, entregaId } = await montar(usuario);
    const registro = new RegistroDeCanais().registrar(
      new CanalWebhook('s', async () => ({ status: 400 })),
    );

    const processador = new ProcessadorDeEntrega(db, repo, registro, {
      resolver: async () => 'https://hook',
    });
    const payload: PayloadEntrega = {
      entregaId,
      notificacaoId: notificacao.id,
      usuarioId: usuario,
      canal: 'webhook',
    };
    // Não deve lançar: falha permanente é registrada, não re-tentada.
    await processador.processar(payload);

    const entrega = await db
      .selectFrom('entregas')
      .selectAll()
      .where('id', '=', entregaId)
      .executeTakeFirstOrThrow();
    expect(entrega.estado).toBe('falha');
  });
});
