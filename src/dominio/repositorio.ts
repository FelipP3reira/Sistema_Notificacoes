import type { Kysely } from 'kysely';

import type { BancoDeDados } from '../db/esquema.js';
import type { Notificacao, NovaNotificacao } from './tipos.js';

interface ResultadoCriacao {
  notificacao: Notificacao;
  // false quando a chave de idempotência já existia: nada foi criado, e o
  // chamador não deve enfileirar entregas de novo.
  nova: boolean;
}

export class RepositorioDeNotificacoes {
  constructor(private readonly db: Kysely<BancoDeDados>) {}

  /**
   * Cria a notificação, ou devolve a existente quando a chave de idempotência
   * repete. A decisão é do banco: `ON CONFLICT ... DO NOTHING` sobre o índice
   * único garante que duas chamadas simultâneas com a mesma chave não gerem
   * duas linhas — a corrida é resolvida onde ela acontece.
   */
  async criarIdempotente(nova: NovaNotificacao): Promise<ResultadoCriacao> {
    const inserida = await this.db
      .insertInto('notificacoes')
      .values({
        usuario_id: nova.usuarioId,
        tipo: nova.tipo,
        titulo: nova.titulo,
        corpo: nova.corpo,
        chave_idempotencia: nova.chaveIdempotencia,
      })
      .onConflict((oc) => oc.columns(['usuario_id', 'chave_idempotencia']).doNothing())
      .returningAll()
      .executeTakeFirst();

    if (inserida) {
      return { notificacao: mapear(inserida), nova: true };
    }

    // Não inseriu: a chave já tinha dono. Busca a que ficou.
    const existente = await this.db
      .selectFrom('notificacoes')
      .selectAll()
      .where('usuario_id', '=', nova.usuarioId)
      .where('chave_idempotencia', '=', nova.chaveIdempotencia)
      .executeTakeFirstOrThrow();

    return { notificacao: mapear(existente), nova: false };
  }

  async buscar(id: number): Promise<Notificacao | null> {
    const linha = await this.db
      .selectFrom('notificacoes')
      .selectAll()
      .where('id', '=', id)
      .executeTakeFirst();
    return linha ? mapear(linha) : null;
  }
}

function mapear(linha: {
  id: number;
  usuario_id: number;
  tipo: string;
  titulo: string;
  corpo: string;
  chave_idempotencia: string;
  criada_em: Date;
}): Notificacao {
  return {
    id: linha.id,
    usuarioId: linha.usuario_id,
    tipo: linha.tipo,
    titulo: linha.titulo,
    corpo: linha.corpo,
    chaveIdempotencia: linha.chave_idempotencia,
    criadaEm: linha.criada_em,
  };
}
