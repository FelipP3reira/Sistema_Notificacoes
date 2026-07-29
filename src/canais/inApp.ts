import type { Kysely } from 'kysely';

import type { BancoDeDados } from '../db/esquema.js';
import type { Canal, ContextoDeEntrega } from './canal.js';

// Publicador do tempo real: o canal in-app grava no banco e avisa quem estiver
// ouvindo. A implementação concreta (Redis pub/sub) entra na fatia do tempo
// real; aqui é só a interface, para o canal não depender do Redis diretamente.
export interface PublicadorEmTempoReal {
  publicar(usuarioId: number, notificacaoId: number): Promise<void>;
}

export class CanalInApp implements Canal {
  readonly nome = 'in_app' as const;

  constructor(
    private readonly db: Kysely<BancoDeDados>,
    private readonly publicador?: PublicadorEmTempoReal,
  ) {}

  async enviar(contexto: ContextoDeEntrega): Promise<void> {
    const { notificacao } = contexto;

    // A caixa de entrada é o próprio registro; nasce não lida (lida_em nulo).
    await this.db
      .insertInto('inapp')
      .values({
        notificacao_id: notificacao.id,
        usuario_id: notificacao.usuarioId,
      })
      .execute();

    // O aviso em tempo real é melhor-esforço: se o publicador falhar, a
    // notificação já está gravada e aparece no próximo carregamento da caixa.
    await this.publicador?.publicar(notificacao.usuarioId, notificacao.id);
  }
}
