import type { FastifyInstance, FastifyRequest } from 'fastify';

import { CaixaDeEntrada } from '../dominio/caixa.js';
import { criarRedis } from '../redis.js';
import { canalDoUsuario } from '../tempoReal/publicador.js';
import type { Dependencias } from './tipos.js';

// As rotas da caixa in-app: listar, contar não lidas, marcar lida e o stream
// SSE em tempo real. O usuário vem do header X-Usuario-Id; numa aplicação real
// seria a sessão autenticada, fora do escopo deste serviço de notificações.
export function registrarRotasInApp(app: FastifyInstance, deps: Dependencias): void {
  const caixa = new CaixaDeEntrada(deps.db);

  app.get('/inapp', async (req) => {
    const usuarioId = usuarioDe(req);
    const [itens, naoLidas] = await Promise.all([
      caixa.listar(usuarioId),
      caixa.naoLidas(usuarioId),
    ]);
    return { itens, naoLidas };
  });

  app.patch<{ Params: { id: string } }>('/inapp/:id/lida', async (req) => {
    const usuarioId = usuarioDe(req);
    const marcada = await caixa.marcarLida(usuarioId, Number(req.params.id));
    return { marcada };
  });

  app.post('/inapp/ler-todas', async (req) => {
    const usuarioId = usuarioDe(req);
    const marcadas = await caixa.marcarTodasLidas(usuarioId);
    return { marcadas };
  });

  // SSE: assina o canal do usuário e empurra um evento a cada notificação nova.
  app.get('/inapp/stream', async (req, resposta) => {
    const usuarioId = usuarioDe(req);

    // hijack: assumimos a resposta crua; o Fastify não tenta serializá-la nem
    // encerrá-la sozinho.
    resposta.hijack();
    resposta.raw.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });

    // Uma conexão Redis dedicada: SUBSCRIBE bloqueia o socket, então não pode
    // ser a conexão compartilhada da aplicação.
    const assinante = criarRedis();
    await assinante.subscribe(canalDoUsuario(usuarioId));
    assinante.on('message', (_canal, mensagem) => {
      resposta.raw.write(`event: notificacao\ndata: ${mensagem}\n\n`);
    });

    // Fecha a conexão Redis quando o cliente desconecta, senão vaza socket.
    req.raw.on('close', () => {
      void assinante.quit();
    });
  });
}

// O usuário vem do header. Sem sessão neste serviço; um id inválido é 400.
function usuarioDe(req: FastifyRequest): number {
  const id = Number(req.headers['x-usuario-id']);
  if (!Number.isInteger(id) || id <= 0) {
    const erro = new Error('Header X-Usuario-Id ausente ou inválido.') as Error & {
      statusCode: number;
    };
    erro.statusCode = 400;
    throw erro;
  }
  return id;
}
