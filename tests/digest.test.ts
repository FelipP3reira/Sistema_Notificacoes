import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { criarBanco } from '../src/db/conexao.js';
import { ServicoDeDigest } from '../src/dominio/digest.js';
import { ServicoDeNotificacao } from '../src/dominio/notificar.js';
import { ServicoDePreferencias } from '../src/dominio/preferencias.js';
import { RepositorioDeNotificacoes } from '../src/dominio/repositorio.js';
import { Fila } from '../src/fila/fila.js';
import { criarRedis } from '../src/redis.js';
import { criarUsuario, limparBanco } from './auxiliar.js';

const db = criarBanco(process.env.DATABASE_URL);
const redis = criarRedis();
const repo = new RepositorioDeNotificacoes(db);
const prefs = new ServicoDePreferencias(db);

let contador = 0;
function montar() {
  const fila = new Fila(`teste-digest-${contador++}`, redis);
  const digest = new ServicoDeDigest(db, fila);
  const servico = new ServicoDeNotificacao(db, repo, prefs, fila, digest);
  return { fila, digest, servico };
}

beforeEach(async () => {
  await limparBanco(db);
  await redis.flushdb();
});
afterAll(async () => {
  await db.destroy();
  redis.disconnect();
});

async function ligarDigest(usuarioId: number, tipo: string, janela = 300) {
  await db
    .insertInto('digest_config')
    .values({ usuario_id: usuarioId, tipo, janela_segundos: janela })
    .execute();
}

describe('digest / agrupamento', () => {
  it('com digest ligado, o e-mail vai para o buffer em vez de entrega imediata', async () => {
    const usuario = await criarUsuario(db, 'a@ex.com');
    await ligarDigest(usuario, 'aviso');
    const { servico } = montar();

    const r = await servico.notificar({
      usuarioId: usuario,
      tipo: 'aviso',
      titulo: 'Um',
      corpo: 'c',
      chaveIdempotencia: 'k1',
    });

    // O in-app segue imediato; o e-mail foi agrupado.
    expect(r.canaisEnfileirados).toEqual(['in_app']);
    expect(r.canaisAgrupados).toEqual(['email']);
  });

  it('cinquenta notificações viram um único resumo, não cinquenta e-mails', async () => {
    const usuario = await criarUsuario(db, 'b@ex.com');
    await ligarDigest(usuario, 'aviso');
    const { servico, fila, digest } = montar();

    for (let i = 0; i < 50; i++) {
      await servico.notificar({
        usuarioId: usuario,
        tipo: 'aviso',
        titulo: `Aviso ${i}`,
        corpo: 'c',
        chaveIdempotencia: `k-${i}`,
      });
    }

    // Um único job de dreno agendado, apesar das 50 notificações.
    const stats = await fila.estatisticas();
    expect(stats.agendados).toBe(1);

    // O dreno junta as 50 num resumo só.
    const resumo = await digest.drenar(usuario, 'email');
    expect(resumo.quantidade).toBe(50);
    expect(resumo.titulos[0]).toBe('Aviso 0');
  });

  it('drenar esvazia o buffer', async () => {
    const usuario = await criarUsuario(db);
    await ligarDigest(usuario, 'aviso');
    const { servico, digest } = montar();

    await servico.notificar({
      usuarioId: usuario,
      tipo: 'aviso',
      titulo: 'Um',
      corpo: 'c',
      chaveIdempotencia: 'k1',
    });

    await digest.drenar(usuario, 'email');
    const segundo = await digest.drenar(usuario, 'email');
    expect(segundo.quantidade).toBe(0);
  });

  it('sem digest configurado, o e-mail é entrega imediata', async () => {
    const usuario = await criarUsuario(db, 'c@ex.com');
    const { servico } = montar();

    const r = await servico.notificar({
      usuarioId: usuario,
      tipo: 'aviso',
      titulo: 'Um',
      corpo: 'c',
      chaveIdempotencia: 'k1',
    });

    expect(new Set(r.canaisEnfileirados)).toEqual(new Set(['in_app', 'email']));
    expect(r.canaisAgrupados).toEqual([]);
  });

  it('o dreno agendado é idempotente por janela', async () => {
    const usuario = await criarUsuario(db);
    const { digest, fila } = montar();

    for (let i = 0; i < 3; i++) {
      const { notificacao } = await repo.criarIdempotente({
        usuarioId: usuario,
        tipo: 'aviso',
        titulo: `N${i}`,
        corpo: 'c',
        chaveIdempotencia: `k-${i}`,
      });
      await digest.acumular(usuario, 'email', notificacao.id, 300);
    }

    // Três notificações na mesma janela, um único job agendado.
    expect((await fila.estatisticas()).agendados).toBe(1);
    const resumo = await digest.drenar(usuario, 'email');
    expect(resumo.quantidade).toBe(3);
  });
});
