import type { Kysely } from 'kysely';

import type { BancoDeDados } from '../db/esquema.js';

export interface ItemDaCaixa {
  id: number;
  notificacaoId: number;
  titulo: string;
  corpo: string;
  lida: boolean;
  criadaEm: Date;
}

// A caixa in-app de um usuário: listar, contar não lidas e marcar como lida.
export class CaixaDeEntrada {
  constructor(private readonly db: Kysely<BancoDeDados>) {}

  async listar(usuarioId: number, limite = 50): Promise<ItemDaCaixa[]> {
    const linhas = await this.db
      .selectFrom('inapp')
      .innerJoin('notificacoes', 'notificacoes.id', 'inapp.notificacao_id')
      .select([
        'inapp.id as id',
        'inapp.notificacao_id as notificacao_id',
        'notificacoes.titulo as titulo',
        'notificacoes.corpo as corpo',
        'inapp.lida_em as lida_em',
        'inapp.criada_em as criada_em',
      ])
      .where('inapp.usuario_id', '=', usuarioId)
      .orderBy('inapp.criada_em', 'desc')
      .limit(limite)
      .execute();

    return linhas.map((l) => ({
      id: l.id,
      notificacaoId: l.notificacao_id,
      titulo: l.titulo,
      corpo: l.corpo,
      lida: l.lida_em !== null,
      criadaEm: l.criada_em,
    }));
  }

  async naoLidas(usuarioId: number): Promise<number> {
    const linha = await this.db
      .selectFrom('inapp')
      .select((eb) => eb.fn.countAll<number>().as('n'))
      .where('usuario_id', '=', usuarioId)
      .where('lida_em', 'is', null)
      .executeTakeFirstOrThrow();
    return Number(linha.n);
  }

  /**
   * Marca como lida. O `where lida_em is null` torna a operação idempotente e
   * preserva o momento da primeira leitura: marcar de novo não reescreve a data.
   * Devolve true se esta chamada foi quem marcou.
   */
  async marcarLida(usuarioId: number, itemId: number): Promise<boolean> {
    const resultado = await this.db
      .updateTable('inapp')
      .set({ lida_em: new Date() })
      .where('id', '=', itemId)
      .where('usuario_id', '=', usuarioId)
      .where('lida_em', 'is', null)
      .executeTakeFirst();

    return Number(resultado.numUpdatedRows) === 1;
  }

  async marcarTodasLidas(usuarioId: number): Promise<number> {
    const resultado = await this.db
      .updateTable('inapp')
      .set({ lida_em: new Date() })
      .where('usuario_id', '=', usuarioId)
      .where('lida_em', 'is', null)
      .executeTakeFirst();

    return Number(resultado.numUpdatedRows);
  }
}
