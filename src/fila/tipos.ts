// Mecanismo de fila reaproveitado do projeto Sistema de Filas
// (github.com/FelipP3reira/Sistema_Filas): ZSET + scripts Lua atomicos, com
// retry+backoff, DLQ, delayed jobs e idempotencia. Aqui e a espinha da entrega
// assincrona de notificacoes, um job por canal.

export type EstadoJob = 'aguardando' | 'agendado' | 'processando' | 'concluido' | 'morto';

export interface Job<TPayload = unknown> {
  id: string;
  tipo: string;
  payload: TPayload;
  prioridade: number;
  tentativas: number;
  maxTentativas: number;
  estado: EstadoJob;
  criadoEm: number;
  processarApos: number;
  ultimoErro: string | null;
}

export interface OpcoesEnfileirar {
  /** Menor número = mais prioritário. Padrão 10. */
  prioridade?: number;
  /** Atraso em ms até o job ficar elegível (delayed job). */
  delayMs?: number;
  /** Chave de idempotência: a mesma chave nunca gera dois jobs. */
  idempotencia?: string;
  maxTentativas?: number;
}

export const PRIORIDADE_PADRAO = 10;
export const MAX_TENTATIVAS_PADRAO = 3;
