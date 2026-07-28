import Fastify, { type FastifyError, type FastifyInstance } from 'fastify';

import { config } from './config.js';
import { db } from './db/conexao.js';
import { registrarRotasInApp } from './rotas/inapp.js';

// Envelope de erro único para toda a API: { erro: { codigo, mensagem } }.
export function criarServidor(): FastifyInstance {
  const app = Fastify({
    logger: config.ambiente !== 'teste',
  });

  app.get('/saude', () => ({ status: 'ok', ambiente: config.ambiente }));

  registrarRotasInApp(app, { db });

  app.setNotFoundHandler((_req, resposta) => {
    void resposta.status(404).send({
      erro: { codigo: 'nao_encontrado', mensagem: 'Rota não encontrada.' },
    });
  });

  app.setErrorHandler((erro: FastifyError, _req, resposta) => {
    // Erro previsto carrega o próprio status; o resto é 500 com mensagem humana.
    const status = erro.statusCode ?? 500;
    if (status >= 500) {
      app.log.error(erro);
      void resposta.status(500).send({
        erro: { codigo: 'erro_interno', mensagem: 'Algo deu errado do nosso lado.' },
      });
      return;
    }
    void resposta.status(status).send({
      erro: { codigo: erro.code ?? 'requisicao_invalida', mensagem: erro.message },
    });
  });

  return app;
}

const executadoDireto = process.argv[1]?.endsWith('servidor.ts');
if (executadoDireto) {
  const app = criarServidor();
  app.listen({ port: config.porta, host: '0.0.0.0' }).catch((erro: unknown) => {
    app.log.error(erro);
    process.exit(1);
  });
}
