import { afterAll, describe, expect, it } from 'vitest';

import { criarRedis } from '../src/redis.js';
import { canalDoUsuario, PublicadorRedis } from '../src/tempoReal/publicador.js';

const redis = criarRedis();

afterAll(() => {
  redis.disconnect();
});

describe('publicador em tempo real', () => {
  it('publica no canal do usuário e um assinante recebe', async () => {
    const assinante = criarRedis();
    await assinante.subscribe(canalDoUsuario(42));

    const recebida = new Promise<string>((resolver) => {
      assinante.on('message', (_canal, mensagem) => resolver(mensagem));
    });

    await new PublicadorRedis(redis).publicar(42, 99);

    const mensagem = JSON.parse(await recebida) as { notificacaoId: number };
    expect(mensagem.notificacaoId).toBe(99);

    await assinante.quit();
  });

  it('o canal é isolado por usuário', async () => {
    const assinante = criarRedis();
    await assinante.subscribe(canalDoUsuario(1));

    let recebeuAlgo = false;
    assinante.on('message', () => {
      recebeuAlgo = true;
    });

    // Publica para OUTRO usuário: o assinante do usuário 1 não pode receber.
    await new PublicadorRedis(redis).publicar(2, 5);
    await new Promise((r) => setTimeout(r, 100));

    expect(recebeuAlgo).toBe(false);
    await assinante.quit();
  });
});
