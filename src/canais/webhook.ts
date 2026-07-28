import { createHmac } from 'node:crypto';

import { type Canal, type ContextoDeEntrega, FalhaDeEntrega } from './canal.js';

// O cliente HTTP é injetado para os testes não fazerem rede de verdade. Em
// produção é o fetch global; nos testes, um duble.
export type ClienteHttp = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string },
) => Promise<{ status: number }>;

export class CanalWebhook implements Canal {
  readonly nome = 'webhook' as const;

  constructor(
    private readonly segredo: string,
    private readonly http: ClienteHttp = fetchPadrao,
  ) {}

  async enviar(contexto: ContextoDeEntrega): Promise<void> {
    const corpo = JSON.stringify({
      id: contexto.notificacao.id,
      tipo: contexto.notificacao.tipo,
      titulo: contexto.notificacao.titulo,
      corpo: contexto.notificacao.corpo,
    });

    // Assinatura HMAC no cabeçalho: quem recebe confere que o payload veio de
    // nós e não foi adulterado. Sem isso, qualquer um forjaria um webhook.
    const assinatura = createHmac('sha256', this.segredo).update(corpo).digest('hex');

    const resposta = await this.http(contexto.destino, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Assinatura': `sha256=${assinatura}`,
      },
      body: corpo,
    });

    if (resposta.status >= 500) {
      // 5xx é do outro lado e pode passar: re-tenta.
      throw new FalhaDeEntrega(`webhook respondeu ${resposta.status}`, false);
    }
    if (resposta.status >= 400) {
      // 4xx é problema do nosso payload/endpoint: insistir só repete o erro.
      throw new FalhaDeEntrega(`webhook rejeitou com ${resposta.status}`, true);
    }
  }
}

const fetchPadrao: ClienteHttp = async (url, init) => {
  const resposta = await fetch(url, init);
  return { status: resposta.status };
};
