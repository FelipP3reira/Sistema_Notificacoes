import type { ColumnType, Generated } from 'kysely';

// O esquema tipado do Kysely. Uma fonte só para as tabelas do banco: se uma
// coluna muda aqui, o compilador cobra o ajuste em toda query.

// Colunas preenchidas pelo banco: opcionais no insert, presentes no select.
type CriadaEm = ColumnType<Date, Date | string | undefined, never>;

export type Canal = 'in_app' | 'email' | 'webhook';
export type EstadoEntrega = 'pendente' | 'enviada' | 'falha' | 'agrupada';

export interface TabelaUsuarios {
  id: Generated<number>;
  email: string;
  criada_em: CriadaEm;
}

export interface TabelaPreferencias {
  usuario_id: number;
  tipo: string;
  canal: Canal;
  habilitado: boolean;
}

export interface TabelaNotificacoes {
  id: Generated<number>;
  usuario_id: number;
  tipo: string;
  titulo: string;
  corpo: string;
  // Única por usuário: a mesma chave nunca gera duas notificações.
  chave_idempotencia: string;
  criada_em: CriadaEm;
}

export interface TabelaEntregas {
  id: Generated<number>;
  notificacao_id: number;
  canal: Canal;
  estado: ColumnType<EstadoEntrega, EstadoEntrega | undefined, EstadoEntrega>;
  tentativas: ColumnType<number, number | undefined, number>;
  ultimo_erro: ColumnType<string | null, string | null | undefined, string | null>;
  criada_em: CriadaEm;
}

export interface TabelaInApp {
  id: Generated<number>;
  notificacao_id: number;
  usuario_id: number;
  // Nulo = não lida. É o que separa lidas de não lidas.
  lida_em: ColumnType<Date | null, Date | null | undefined, Date | null>;
  criada_em: CriadaEm;
}

export interface TabelaDigestBuffer {
  id: Generated<number>;
  usuario_id: number;
  canal: Canal;
  notificacao_id: number;
  criada_em: CriadaEm;
}

export interface TabelaDigestConfig {
  usuario_id: number;
  tipo: string;
  janela_segundos: ColumnType<number, number | undefined, number>;
}

export interface BancoDeDados {
  usuarios: TabelaUsuarios;
  preferencias: TabelaPreferencias;
  notificacoes: TabelaNotificacoes;
  entregas: TabelaEntregas;
  inapp: TabelaInApp;
  digest_buffer: TabelaDigestBuffer;
  digest_config: TabelaDigestConfig;
}
