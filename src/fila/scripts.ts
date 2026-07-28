// Mecanismo de fila reaproveitado do projeto Sistema de Filas
// (github.com/FelipP3reira/Sistema_Filas): ZSET + scripts Lua atomicos, com
// retry+backoff, DLQ, delayed jobs e idempotencia. Aqui e a espinha da entrega
// assincrona de notificacoes, um job por canal.

import type { Redis } from 'ioredis';

// Cada operação do mecanismo é um script Lua: roda atômico no Redis, então
// dois workers nunca enxergam o mesmo job "livre" ao mesmo tempo e nada fica
// meio-gravado.

// KEYS: [idempotencia, job, prontos, agendados]
// ARGV: [id, jobJson, score, processarApos, agora]
// Devolve o id efetivo: o novo, ou o do job já existente para a mesma chave.
const ENFILEIRAR = `
local existente = redis.call('GET', KEYS[1])
if existente then
  return existente
end
redis.call('SET', KEYS[1], ARGV[1])
redis.call('SET', KEYS[2], ARGV[2])
if tonumber(ARGV[4]) > tonumber(ARGV[5]) then
  redis.call('ZADD', KEYS[4], ARGV[4], ARGV[1])
else
  redis.call('ZADD', KEYS[3], ARGV[3], ARGV[1])
end
return ARGV[1]
`;

// KEYS: [prontos, processando, prefixoJob]
// ARGV: [leaseDeadline]
// Tira o job mais prioritário de prontos e o põe em processando com deadline
// de lease. Devolve o JSON do job (tentativa incrementada) ou nil.
const RESERVAR = `
local pop = redis.call('ZPOPMIN', KEYS[1])
if #pop == 0 then
  return nil
end
local id = pop[1]
local chaveJob = KEYS[3] .. id
local cru = redis.call('GET', chaveJob)
if not cru then
  return nil
end
local job = cjson.decode(cru)
job['estado'] = 'processando'
job['tentativas'] = job['tentativas'] + 1
local atualizado = cjson.encode(job)
redis.call('SET', chaveJob, atualizado)
redis.call('ZADD', KEYS[2], ARGV[1], id)
return atualizado
`;

// KEYS: [agendados, prontos, prefixoJob]
// ARGV: [agora, limite]
// Move os agendados já vencidos de volta para prontos. Devolve quantos moveu.
const PROMOVER = `
local vencidos = redis.call('ZRANGEBYSCORE', KEYS[1], '-inf', ARGV[1], 'LIMIT', 0, tonumber(ARGV[2]))
local movidos = 0
for _, id in ipairs(vencidos) do
  local chaveJob = KEYS[3] .. id
  local cru = redis.call('GET', chaveJob)
  if cru then
    local job = cjson.decode(cru)
    job['estado'] = 'aguardando'
    redis.call('SET', chaveJob, cjson.encode(job))
    local score = job['prioridade'] * 1e13 + job['criadoEm']
    redis.call('ZADD', KEYS[2], score, id)
  end
  redis.call('ZREM', KEYS[1], id)
  movidos = movidos + 1
end
return movidos
`;

// KEYS: [processando, job]
// ARGV: [id]
const COMPLETAR = `
redis.call('ZREM', KEYS[1], ARGV[1])
redis.call('DEL', KEYS[2])
return 1
`;

// KEYS: [processando, job, agendados, dlq]
// ARGV: [id, processarApos, erro]
// Ainda tem tentativa? reagenda (backoff já veio no processarApos). Esgotou?
// vai pra dead-letter. A decisão é atômica e olha o tentativas atual do job.
const FALHAR = `
local cru = redis.call('GET', KEYS[2])
if not cru then
  return 'ausente'
end
local job = cjson.decode(cru)
redis.call('ZREM', KEYS[1], ARGV[1])
if job['tentativas'] < job['maxTentativas'] then
  job['estado'] = 'agendado'
  job['processarApos'] = tonumber(ARGV[2])
  job['ultimoErro'] = ARGV[3]
  redis.call('SET', KEYS[2], cjson.encode(job))
  redis.call('ZADD', KEYS[3], ARGV[2], ARGV[1])
  return 'reagendado'
else
  job['estado'] = 'morto'
  job['ultimoErro'] = ARGV[3]
  redis.call('SET', KEYS[2], cjson.encode(job))
  redis.call('RPUSH', KEYS[4], ARGV[1])
  return 'morto'
end
`;

// KEYS: [processando, prontos, dlq, prefixoJob]
// ARGV: [agora, limite]
// Jobs cujo lease venceu = worker provavelmente caiu no meio. Devolve para
// prontos (respeitando maxTentativas) ou manda para a DLQ. Devolve quantos.
const RECUPERAR = `
local vencidos = redis.call('ZRANGEBYSCORE', KEYS[1], '-inf', ARGV[1], 'LIMIT', 0, tonumber(ARGV[2]))
local recuperados = 0
for _, id in ipairs(vencidos) do
  redis.call('ZREM', KEYS[1], id)
  local chaveJob = KEYS[4] .. id
  local cru = redis.call('GET', chaveJob)
  if cru then
    local job = cjson.decode(cru)
    if job['tentativas'] < job['maxTentativas'] then
      job['estado'] = 'aguardando'
      job['ultimoErro'] = 'lease expirado (worker provavelmente caiu)'
      redis.call('SET', chaveJob, cjson.encode(job))
      local score = job['prioridade'] * 1e13 + job['criadoEm']
      redis.call('ZADD', KEYS[2], score, id)
    else
      job['estado'] = 'morto'
      job['ultimoErro'] = 'lease expirado e tentativas esgotadas'
      redis.call('SET', chaveJob, cjson.encode(job))
      redis.call('RPUSH', KEYS[3], id)
    end
    recuperados = recuperados + 1
  end
end
return recuperados
`;

export interface RedisComScripts extends Redis {
  filaEnfileirar(
    chaveIdem: string,
    chaveJob: string,
    prontos: string,
    agendados: string,
    id: string,
    jobJson: string,
    score: string,
    processarApos: string,
    agora: string,
  ): Promise<string>;
  filaReservar(
    prontos: string,
    processando: string,
    prefixoJob: string,
    leaseDeadline: string,
  ): Promise<string | null>;
  filaPromover(
    agendados: string,
    prontos: string,
    prefixoJob: string,
    agora: string,
    limite: string,
  ): Promise<number>;
  filaCompletar(processando: string, chaveJob: string, id: string): Promise<number>;
  filaRecuperar(
    processando: string,
    prontos: string,
    dlq: string,
    prefixoJob: string,
    agora: string,
    limite: string,
  ): Promise<number>;
  filaFalhar(
    processando: string,
    chaveJob: string,
    agendados: string,
    dlq: string,
    id: string,
    processarApos: string,
    erro: string,
  ): Promise<string>;
}

export function registrarScripts(redis: Redis): RedisComScripts {
  redis.defineCommand('filaEnfileirar', { numberOfKeys: 4, lua: ENFILEIRAR });
  redis.defineCommand('filaReservar', { numberOfKeys: 3, lua: RESERVAR });
  redis.defineCommand('filaPromover', { numberOfKeys: 3, lua: PROMOVER });
  redis.defineCommand('filaCompletar', { numberOfKeys: 2, lua: COMPLETAR });
  redis.defineCommand('filaFalhar', { numberOfKeys: 4, lua: FALHAR });
  redis.defineCommand('filaRecuperar', { numberOfKeys: 4, lua: RECUPERAR });
  return redis as RedisComScripts;
}
