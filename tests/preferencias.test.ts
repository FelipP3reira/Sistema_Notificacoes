import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { criarBanco } from '../src/db/conexao.js';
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
function novoServico(): ServicoDeNotificacao {
  // Fila própria por teste para os jobs não se misturarem.
  const fila = new Fila(`teste-notif-${contador++}`, redis);
  return new ServicoDeNotificacao(db, repo, prefs, fila);
}

beforeEach(async () => {
  await limparBanco(db);
  await redis.flushdb();
});
afterAll(async () => {
  await db.destroy();
  redis.disconnect();
});

function nova(usuarioId: number, chave = 'k') {
  return { usuarioId, tipo: 'aviso', titulo: 'Oi', corpo: 'c', chaveIdempotencia: chave };
}

describe('roteamento por preferência', () => {
  it('sem configuração, usa o padrão (in-app e e-mail, não webhook)', async () => {
    const usuario = await criarUsuario(db);

    const r = await novoServico().notificar(nova(usuario));

    expect(new Set(r.canaisEnfileirados)).toEqual(new Set(['in_app', 'email']));
  });

  it('opt-out de e-mail tira o e-mail do roteamento', async () => {
    const usuario = await criarUsuario(db);
    await prefs.definir(usuario, 'aviso', 'email', false);

    const r = await novoServico().notificar(nova(usuario));

    expect(r.canaisEnfileirados).toEqual(['in_app']);
  });

  it('opt-in de webhook liga um canal desligado por padrão', async () => {
    const usuario = await criarUsuario(db);
    await prefs.definir(usuario, 'aviso', 'webhook', true);

    const r = await novoServico().notificar(nova(usuario));

    expect(new Set(r.canaisEnfileirados)).toEqual(new Set(['in_app', 'email', 'webhook']));
  });

  it('a preferência é por tipo: opt-out num tipo não afeta o outro', async () => {
    const usuario = await criarUsuario(db);
    await prefs.definir(usuario, 'aviso', 'email', false);

    const outro = await novoServico().notificar({
      usuarioId: usuario,
      tipo: 'promocao',
      titulo: 'Oi',
      corpo: 'c',
      chaveIdempotencia: 'k2',
    });

    expect(new Set(outro.canaisEnfileirados)).toEqual(new Set(['in_app', 'email']));
  });
});

describe('fallback de canal', () => {
  it('sem nenhum canal habilitado, cai na rede de segurança (in-app)', async () => {
    const usuario = await criarUsuario(db);
    await prefs.definir(usuario, 'aviso', 'in_app', false);
    await prefs.definir(usuario, 'aviso', 'email', false);
    await prefs.definir(usuario, 'aviso', 'webhook', false);

    const r = await novoServico().notificar(nova(usuario));

    // A notificação não some em silêncio: aparece ao menos no in-app.
    expect(r.canaisEnfileirados).toEqual(['in_app']);
  });
});

describe('idempotência ponta a ponta', () => {
  it('notificar de novo com a mesma chave não enfileira entregas', async () => {
    const usuario = await criarUsuario(db);
    const servico = novoServico();

    const primeira = await servico.notificar(nova(usuario, 'igual'));
    const segunda = await servico.notificar(nova(usuario, 'igual'));

    expect(primeira.nova).toBe(true);
    expect(segunda.nova).toBe(false);
    expect(segunda.canaisEnfileirados).toEqual([]);

    const entregas = await db
      .selectFrom('entregas')
      .select((eb) => eb.fn.countAll<number>().as('n'))
      .executeTakeFirstOrThrow();
    // Só as da primeira chamada (in_app + email).
    expect(Number(entregas.n)).toBe(2);
  });
});
