// Configuração lida uma vez, na subida. Falta de variável obrigatória derruba
// o processo aqui, não na primeira requisição.
function obrigatoria(nome: string): string {
  const valor = process.env[nome];
  if (valor === undefined || valor === '') {
    throw new Error(`Variável de ambiente ${nome} é obrigatória.`);
  }
  return valor;
}

function opcional(nome: string, padrao: string): string {
  return process.env[nome] ?? padrao;
}

export const config = {
  ambiente: opcional('AMBIENTE', 'desenvolvimento'),
  porta: Number(opcional('PORTA', '3009')),
  databaseUrl: obrigatoria('DATABASE_URL'),
  redisUrl: obrigatoria('REDIS_URL'),
} as const;
