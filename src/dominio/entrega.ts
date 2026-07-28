import type { Kysely } from 'kysely';

import { FalhaDeEntrega } from '../canais/canal.js';
import type { RegistroDeCanais } from '../canais/registro.js';
import type { BancoDeDados, Canal as NomeCanal } from '../db/esquema.js';
import type { RepositorioDeNotificacoes } from './repositorio.js';
import type { PayloadEntrega } from './tipos.js';

// Resolve para onde entregar, dado o usuário e o canal: e-mail do usuário, URL
// do webhook, etc. Separado do canal para que o canal não conheça o banco.
export interface ResolvedorDeDestino {
  resolver(usuarioId: number, canal: NomeCanal): Promise<string | null>;
}

/**
 * Processa um job de entrega: pega a notificação, resolve o destino, chama o
 * canal e marca o resultado.
 *
 * O contrato com a fila é pelo lançar/não-lançar:
 * - sucesso ou falha PERMANENTE → não lança. O job completa e não re-tenta;
 *   insistir num payload inválido só repetiria o erro.
 * - falha TEMPORÁRIA → lança. A fila reagenda com backoff até esgotar e mandar
 *   para a DLQ. É o retry por canal, um canal por job.
 */
export class ProcessadorDeEntrega {
  constructor(
    private readonly db: Kysely<BancoDeDados>,
    private readonly repo: RepositorioDeNotificacoes,
    private readonly registro: RegistroDeCanais,
    private readonly destinos: ResolvedorDeDestino,
  ) {}

  async processar(payload: PayloadEntrega): Promise<void> {
    const notificacao = await this.repo.buscar(payload.notificacaoId);
    if (!notificacao) {
      await this.marcar(payload.entregaId, 'falha', 'notificação não existe mais');
      return;
    }

    const destino = await this.destinos.resolver(payload.usuarioId, payload.canal);
    if (destino === null) {
      await this.marcar(payload.entregaId, 'falha', `sem destino para o canal ${payload.canal}`);
      return;
    }

    const canal = this.registro.obter(payload.canal);

    try {
      await canal.enviar({ entregaId: payload.entregaId, notificacao, destino });
      await this.marcar(payload.entregaId, 'enviada', null);
    } catch (erro) {
      const permanente = erro instanceof FalhaDeEntrega && erro.permanente;
      await this.marcar(payload.entregaId, permanente ? 'falha' : 'pendente', mensagem(erro));
      if (!permanente) {
        // Relança para a fila reagendar; a falha permanente já ficou registrada
        // e o job completa sem re-tentar.
        throw erro;
      }
    }
  }

  private async marcar(
    entregaId: number,
    estado: 'enviada' | 'falha' | 'pendente',
    erro: string | null,
  ): Promise<void> {
    await this.db
      .updateTable('entregas')
      .set({ estado, ultimo_erro: erro, tentativas: (eb) => eb('tentativas', '+', 1) })
      .where('id', '=', entregaId)
      .execute();
  }
}

function mensagem(erro: unknown): string {
  return erro instanceof Error ? erro.message : String(erro);
}
