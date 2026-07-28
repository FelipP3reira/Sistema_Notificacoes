import { sql } from 'kysely';

import { criarBanco } from './conexao.js';

// Migração idempotente e sem dependência externa: um arquivo, roda na subida e
// pode rodar de novo sem quebrar. Para um projeto deste tamanho, CREATE TABLE
// IF NOT EXISTS é mais honesto que uma ferramenta de migração com versões.
export async function migrar(url?: string): Promise<void> {
  const db = criarBanco(url);
  try {
    await sql`
      CREATE TABLE IF NOT EXISTS usuarios (
        id BIGSERIAL PRIMARY KEY,
        email TEXT NOT NULL UNIQUE,
        criada_em TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `.execute(db);

    await sql`
      CREATE TABLE IF NOT EXISTS preferencias (
        usuario_id BIGINT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
        tipo TEXT NOT NULL,
        canal TEXT NOT NULL,
        habilitado BOOLEAN NOT NULL,
        PRIMARY KEY (usuario_id, tipo, canal)
      )
    `.execute(db);

    await sql`
      CREATE TABLE IF NOT EXISTS notificacoes (
        id BIGSERIAL PRIMARY KEY,
        usuario_id BIGINT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
        tipo TEXT NOT NULL,
        titulo TEXT NOT NULL,
        corpo TEXT NOT NULL,
        chave_idempotencia TEXT NOT NULL,
        criada_em TIMESTAMPTZ NOT NULL DEFAULT now(),
        UNIQUE (usuario_id, chave_idempotencia)
      )
    `.execute(db);

    await sql`
      CREATE TABLE IF NOT EXISTS entregas (
        id BIGSERIAL PRIMARY KEY,
        notificacao_id BIGINT NOT NULL REFERENCES notificacoes(id) ON DELETE CASCADE,
        canal TEXT NOT NULL,
        estado TEXT NOT NULL DEFAULT 'pendente',
        tentativas INTEGER NOT NULL DEFAULT 0,
        ultimo_erro TEXT,
        criada_em TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `.execute(db);

    await sql`
      CREATE TABLE IF NOT EXISTS inapp (
        id BIGSERIAL PRIMARY KEY,
        notificacao_id BIGINT NOT NULL REFERENCES notificacoes(id) ON DELETE CASCADE,
        usuario_id BIGINT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
        lida_em TIMESTAMPTZ,
        criada_em TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `.execute(db);

    // A caixa in-app é sempre lida por usuário, mais recentes primeiro.
    await sql`
      CREATE INDEX IF NOT EXISTS ix_inapp_usuario ON inapp (usuario_id, criada_em DESC)
    `.execute(db);

    // Buffer do digest: em vez de mandar 50 e-mails, as notificações de um tipo
    // que o usuário configurou como digest esperam aqui e viram um resumo.
    await sql`
      CREATE TABLE IF NOT EXISTS digest_buffer (
        id BIGSERIAL PRIMARY KEY,
        usuario_id BIGINT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
        canal TEXT NOT NULL,
        notificacao_id BIGINT NOT NULL REFERENCES notificacoes(id) ON DELETE CASCADE,
        criada_em TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `.execute(db);

    await sql`
      CREATE INDEX IF NOT EXISTS ix_digest_usuario_canal
        ON digest_buffer (usuario_id, canal)
    `.execute(db);

    // Quais tipos o usuário quer receber agrupados, e com que janela.
    await sql`
      CREATE TABLE IF NOT EXISTS digest_config (
        usuario_id BIGINT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
        tipo TEXT NOT NULL,
        janela_segundos INTEGER NOT NULL DEFAULT 300,
        PRIMARY KEY (usuario_id, tipo)
      )
    `.execute(db);
  } finally {
    await db.destroy();
  }
}

// Permite rodar direto: `npm run migrar`.
const executadoDireto = process.argv[1]?.endsWith('migrar.ts');
if (executadoDireto) {
  migrar()
    .then(() => {
      console.info('Migração concluída.');
      process.exit(0);
    })
    .catch((erro: unknown) => {
      console.error('Falha na migração:', erro);
      process.exit(1);
    });
}
