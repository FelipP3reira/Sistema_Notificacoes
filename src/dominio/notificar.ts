import type { Kysely } from 'kysely';

import type { Fila } from '../fila/fila.js';
import type { BancoDeDados, Canal as NomeCanal } from '../db/esquema.js';
import type { ServicoDePreferencias } from './preferencias.js';
import type { RepositorioDeNotificacoes } from './repositorio.js';
import { type NovaNotificacao, type PayloadEntrega, TIPO_JOB_ENTREGA } from './tipos.js';

// Canal de rede de segurança: se o usuário desabilitou todos os canais para
// aquele tipo, a notificação ainda aparece aqui. Uma notificação não pode sumir
// em silêncio só porque a configuração ficou vazia. É opt-out à prova de erro.
const CANAL_DE_SEGURANCA: NomeCanal = 'in_app';

export interface ResultadoNotificacao {
  notificacaoId: number;
  // Canais para os quais uma entrega foi criada e enfileirada.
  canaisEnfileirados: NomeCanal[];
  // false quando a chave de idempotência repetiu: nada foi enfileirado de novo.
  nova: boolean;
}

export class ServicoDeNotificacao {
  constructor(
    private readonly db: Kysely<BancoDeDados>,
    private readonly repo: RepositorioDeNotificacoes,
    private readonly preferencias: ServicoDePreferencias,
    private readonly fila: Fila,
  ) {}

  async notificar(nova: NovaNotificacao): Promise<ResultadoNotificacao> {
    const { notificacao, nova: eNova } = await this.repo.criarIdempotente(nova);

    // Chave repetida: a notificação já existe e já foi enfileirada antes. Não
    // duplica entregas.
    if (!eNova) {
      return { notificacaoId: notificacao.id, canaisEnfileirados: [], nova: false };
    }

    const habilitados = await this.preferencias.canaisHabilitados(nova.usuarioId, nova.tipo);
    // Fallback: sem nenhum canal habilitado, cai na rede de segurança.
    const alvos = habilitados.length > 0 ? habilitados : [CANAL_DE_SEGURANCA];

    const enfileirados: NomeCanal[] = [];
    for (const canal of alvos) {
      const entrega = await this.db
        .insertInto('entregas')
        .values({ notificacao_id: notificacao.id, canal })
        .returning('id')
        .executeTakeFirstOrThrow();

      const payload: PayloadEntrega = {
        entregaId: entrega.id,
        notificacaoId: notificacao.id,
        usuarioId: nova.usuarioId,
        canal,
      };
      // Idempotência da fila por (notificação, canal): reenfileirar a mesma
      // entrega não cria job duplicado, mesmo que a rota seja chamada de novo.
      await this.fila.enfileirar(TIPO_JOB_ENTREGA, payload, {
        idempotencia: `entrega:${notificacao.id}:${canal}`,
      });
      enfileirados.push(canal);
    }

    return { notificacaoId: notificacao.id, canaisEnfileirados: enfileirados, nova: true };
  }
}
