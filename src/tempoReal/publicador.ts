import type { Redis } from 'ioredis';

import type { PublicadorEmTempoReal } from '../canais/inApp.js';

// Canal de pub/sub por usuário. O SSE assina esse canal; o publicador escreve
// nele quando uma notificação in-app é criada.
export function canalDoUsuario(usuarioId: number): string {
  return `tempo-real:usuario:${usuarioId}`;
}

export class PublicadorRedis implements PublicadorEmTempoReal {
  constructor(private readonly redis: Redis) {}

  async publicar(usuarioId: number, notificacaoId: number): Promise<void> {
    await this.redis.publish(canalDoUsuario(usuarioId), JSON.stringify({ notificacaoId }));
  }
}
