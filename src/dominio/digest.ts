import type { Kysely } from 'kysely';

import type { BancoDeDados, Canal as NomeCanal } from '../db/esquema.js';
import type { Fila } from '../fila/fila.js';

export const TIPO_JOB_DIGEST = 'digest';

export interface PayloadDigest {
  usuarioId: number;
  canal: NomeCanal;
}

export interface Resumo {
  usuarioId: number;
  canal: NomeCanal;
  quantidade: number;
  titulos: string[];
}

export class ServicoDeDigest {
  constructor(
    private readonly db: Kysely<BancoDeDados>,
    private readonly fila: Fila,
  ) {}

  /** A janela de digest do usuário para o tipo, ou null se não usa digest. */
  async janelaSegundos(usuarioId: number, tipo: string): Promise<number | null> {
    const linha = await this.db
      .selectFrom('digest_config')
      .select('janela_segundos')
      .where('usuario_id', '=', usuarioId)
      .where('tipo', '=', tipo)
      .executeTakeFirst();
    return linha?.janela_segundos ?? null;
  }

  /**
   * Guarda a notificação no buffer e agenda o dreno para daqui a `janelaSegundos`.
   * O agendamento é idempotente por (usuário, canal): a chave da fila garante
   * que várias notificações na mesma janela criem um único job de dreno — é o
   * que evita mandar 50 e-mails, juntando tudo num resumo.
   */
  async acumular(
    usuarioId: number,
    canal: NomeCanal,
    notificacaoId: number,
    janelaSegundos: number,
  ): Promise<void> {
    await this.db
      .insertInto('digest_buffer')
      .values({ usuario_id: usuarioId, canal, notificacao_id: notificacaoId })
      .execute();

    await this.fila.enfileirar<PayloadDigest>(
      TIPO_JOB_DIGEST,
      { usuarioId, canal },
      {
        delayMs: janelaSegundos * 1000,
        // Uma janela = um job. A segunda notificação não agenda outro dreno.
        idempotencia: `digest:${usuarioId}:${canal}`,
      },
    );
  }

  /**
   * Tira tudo do buffer do usuário/canal e devolve o resumo. Esvaziar aqui
   * libera a próxima janela para agendar um novo dreno.
   */
  async drenar(usuarioId: number, canal: NomeCanal): Promise<Resumo> {
    const itens = await this.db
      .selectFrom('digest_buffer')
      .innerJoin('notificacoes', 'notificacoes.id', 'digest_buffer.notificacao_id')
      .select(['notificacoes.titulo as titulo'])
      .where('digest_buffer.usuario_id', '=', usuarioId)
      .where('digest_buffer.canal', '=', canal)
      .orderBy('digest_buffer.criada_em', 'asc')
      .execute();

    await this.db
      .deleteFrom('digest_buffer')
      .where('usuario_id', '=', usuarioId)
      .where('canal', '=', canal)
      .execute();

    return {
      usuarioId,
      canal,
      quantidade: itens.length,
      titulos: itens.map((i) => i.titulo),
    };
  }
}
