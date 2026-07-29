import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { Fila } from '../src/fila/fila.js';
import { Worker } from '../src/fila/worker.js';
import { criarRedis } from '../src/redis.js';

const redis = criarRedis();

beforeEach(() => redis.flushdb());
afterAll(() => {
  redis.disconnect();
});

describe('fila reaproveitada', () => {
  it('enfileira e um worker entrega o job', async () => {
    const fila = new Fila('teste-entrega', redis);
    const entregues: number[] = [];

    await fila.enfileirar('entrega', { entregaId: 1 });

    const worker = new Worker(fila, { intervaloVazioMs: 20 });
    worker.registrar<{ entregaId: number }>('entrega', (job) => {
      entregues.push(job.payload.entregaId);
    });
    worker.iniciar();
    await esperar(() => entregues.length === 1);
    await worker.parar();

    expect(entregues).toEqual([1]);
  });

  it('a idempotência da fila não duplica o job', async () => {
    const fila = new Fila('teste-idem', redis);

    await fila.enfileirar('entrega', { entregaId: 1 }, { idempotencia: 'chave' });
    await fila.enfileirar('entrega', { entregaId: 1 }, { idempotencia: 'chave' });

    expect((await fila.estatisticas()).prontos).toBe(1);
  });

  it('esgotar as tentativas manda o job para a DLQ', async () => {
    const fila = new Fila('teste-dlq', redis);
    await fila.enfileirar('entrega', { entregaId: 9 }, { maxTentativas: 2 });

    let tentativas = 0;
    const worker = new Worker(fila, { backoffBaseMs: 5, intervaloVazioMs: 20 });
    worker.registrar('entrega', () => {
      tentativas += 1;
      throw new Error('canal fora do ar');
    });
    worker.iniciar();
    await esperar(async () => (await fila.estatisticas()).dlq === 1, 3000);
    await worker.parar();

    expect(tentativas).toBe(2);
    const mortos = await fila.listarDlq();
    expect(mortos[0]?.ultimoErro).toContain('canal fora do ar');
  });
});

async function esperar(
  condicao: () => boolean | Promise<boolean>,
  timeoutMs = 2000,
): Promise<void> {
  const limite = Date.now() + timeoutMs;
  while (Date.now() < limite) {
    if (await condicao()) {
      return;
    }
    await new Promise((r) => setTimeout(r, 15));
  }
  throw new Error('condição não satisfeita a tempo');
}
