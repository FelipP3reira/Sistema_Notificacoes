import { describe, expect, it } from 'vitest';

import { criarServidor } from '../src/servidor.js';

describe('saúde e erros', () => {
  it('responde /saude com ok', async () => {
    const app = criarServidor();
    const resposta = await app.inject({ method: 'GET', url: '/saude' });

    expect(resposta.statusCode).toBe(200);
    expect(resposta.json()).toEqual({ status: 'ok', ambiente: 'teste' });
    await app.close();
  });

  it('rota inexistente devolve o envelope de erro', async () => {
    const app = criarServidor();
    const resposta = await app.inject({ method: 'GET', url: '/nao-existe' });

    expect(resposta.statusCode).toBe(404);
    expect(resposta.json()).toMatchObject({ erro: { codigo: 'nao_encontrado' } });
    await app.close();
  });
});
