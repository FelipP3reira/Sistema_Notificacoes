import type { Kysely } from 'kysely';

import type { BancoDeDados, Canal as NomeCanal } from '../db/esquema.js';

// Padrão explícito quando o usuário nunca configurou aquele tipo/canal. Ausência
// de registro não pode virar comportamento acidental: aqui a regra é escrita.
// In-app e e-mail entram por padrão; webhook é opt-in, porque exige um endpoint
// configurado e não faz sentido ligar sozinho.
const PADRAO: Record<NomeCanal, boolean> = {
  in_app: true,
  email: true,
  webhook: false,
};

export class ServicoDePreferencias {
  constructor(private readonly db: Kysely<BancoDeDados>) {}

  /**
   * Os canais habilitados para um usuário num tipo de notificação. Começa do
   * padrão e sobrepõe o que o usuário decidiu — opt-in liga um canal desligado
   * por padrão, opt-out desliga um ligado.
   */
  async canaisHabilitados(usuarioId: number, tipo: string): Promise<NomeCanal[]> {
    const registros = await this.db
      .selectFrom('preferencias')
      .select(['canal', 'habilitado'])
      .where('usuario_id', '=', usuarioId)
      .where('tipo', '=', tipo)
      .execute();

    const decisao = { ...PADRAO };
    for (const r of registros) {
      decisao[r.canal] = r.habilitado;
    }

    return (Object.keys(decisao) as NomeCanal[]).filter((canal) => decisao[canal]);
  }

  /** Grava a escolha do usuário para um par (tipo, canal). */
  async definir(
    usuarioId: number,
    tipo: string,
    canal: NomeCanal,
    habilitado: boolean,
  ): Promise<void> {
    await this.db
      .insertInto('preferencias')
      .values({ usuario_id: usuarioId, tipo, canal, habilitado })
      .onConflict((oc) => oc.columns(['usuario_id', 'tipo', 'canal']).doUpdateSet({ habilitado }))
      .execute();
  }
}
