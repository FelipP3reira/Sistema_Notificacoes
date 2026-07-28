import type { Canal } from '../db/esquema.js';

export type { Canal };

export interface NovaNotificacao {
  usuarioId: number;
  tipo: string;
  titulo: string;
  corpo: string;
  // A mesma chave para o mesmo usuário nunca gera duas notificações.
  chaveIdempotencia: string;
}

export interface Notificacao {
  id: number;
  usuarioId: number;
  tipo: string;
  titulo: string;
  corpo: string;
  chaveIdempotencia: string;
  criadaEm: Date;
}

// Payload do job de entrega: uma entrega é uma notificação num canal.
export interface PayloadEntrega {
  entregaId: number;
  notificacaoId: number;
  usuarioId: number;
  canal: Canal;
}

export const TIPO_JOB_ENTREGA = 'entrega';
