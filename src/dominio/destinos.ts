import type { Kysely } from 'kysely';

import type { BancoDeDados, Canal as NomeCanal } from '../db/esquema.js';
import type { ResolvedorDeDestino } from './entrega.js';

/**
 * Resolvedor padrão:
 * - in_app não precisa de destino (o registro é gravado direto no banco);
 * - email é o e-mail do usuário;
 * - webhook vem de um mapa injetado (a fatia de preferências guardará a URL por
 *   usuário; por ora é passado de fora, o que também facilita os testes).
 */
export class ResolvedorPadrao implements ResolvedorDeDestino {
  constructor(
    private readonly db: Kysely<BancoDeDados>,
    private readonly urlWebhook: (usuarioId: number) => Promise<string | null> = async () => null,
  ) {}

  async resolver(usuarioId: number, canal: NomeCanal): Promise<string | null> {
    if (canal === 'in_app') {
      return 'in_app';
    }
    if (canal === 'email') {
      const linha = await this.db
        .selectFrom('usuarios')
        .select('email')
        .where('id', '=', usuarioId)
        .executeTakeFirst();
      return linha?.email ?? null;
    }
    return this.urlWebhook(usuarioId);
  }
}
