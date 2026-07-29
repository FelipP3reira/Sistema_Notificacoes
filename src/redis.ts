import { Redis } from 'ioredis';

import { config } from './config.js';

// maxRetriesPerRequest: null deixa comandos bloqueantes esperarem sem serem
// cortados — o worker da fila depende disso. É a mesma escolha do Sistema de
// Filas, de onde o mecanismo veio.
export function criarRedis(url: string = config.redisUrl): Redis {
  return new Redis(url, { maxRetriesPerRequest: null });
}
