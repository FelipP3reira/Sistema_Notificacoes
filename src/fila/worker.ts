// Mecanismo de fila reaproveitado do projeto Sistema de Filas
// (github.com/FelipP3reira/Sistema_Filas): ZSET + scripts Lua atomicos, com
// retry+backoff, DLQ, delayed jobs e idempotencia. Aqui e a espinha da entrega
// assincrona de notificacoes, um job por canal.

import type { Fila } from './fila.js';
import type { Job } from './tipos.js';

export type Manipulador<TPayload> = (job: Job<TPayload>) => Promise<void> | void;

export interface OpcoesWorker {
  /** Quantos jobs processa em paralelo. Padrão 1. */
  concorrencia?: number;
  /** Tempo de lease de cada job (visibility timeout). Padrão 30s. */
  leaseMs?: number;
  /** Base do backoff exponencial: base * 2^(tentativa-1) + jitter. Padrão 1s. */
  backoffBaseMs?: number;
  /** Espera entre reservas quando a fila está vazia. Padrão 100ms. */
  intervaloVazioMs?: number;
}

export class Worker {
  private readonly fila: Fila;
  private readonly manipuladores = new Map<string, Manipulador<unknown>>();
  private readonly concorrencia: number;
  private readonly leaseMs: number;
  private readonly backoffBaseMs: number;
  private readonly intervaloVazioMs: number;

  private rodando = false;
  private lacos: Promise<void>[] = [];

  constructor(fila: Fila, opcoes: OpcoesWorker = {}) {
    this.fila = fila;
    this.concorrencia = opcoes.concorrencia ?? 1;
    this.leaseMs = opcoes.leaseMs ?? 30_000;
    this.backoffBaseMs = opcoes.backoffBaseMs ?? 1000;
    this.intervaloVazioMs = opcoes.intervaloVazioMs ?? 100;
  }

  registrar<TPayload>(tipo: string, manipulador: Manipulador<TPayload>): void {
    this.manipuladores.set(tipo, manipulador as Manipulador<unknown>);
  }

  iniciar(): void {
    if (this.rodando) {
      return;
    }
    this.rodando = true;
    this.lacos = Array.from({ length: this.concorrencia }, () => this.laco());
  }

  async parar(): Promise<void> {
    this.rodando = false;
    await Promise.all(this.lacos);
    this.lacos = [];
  }

  private async laco(): Promise<void> {
    while (this.rodando) {
      try {
        await this.fila.promover();
        await this.fila.recuperarExpirados();
        const job = await this.fila.reservar(this.leaseMs);
        if (!job) {
          await dormir(this.intervaloVazioMs);
          continue;
        }
        await this.processar(job);
      } catch (erro) {
        // Erro de infraestrutura (Redis) não pode derrubar o loop.
        console.error('Erro no loop do worker:', erro);
        await dormir(this.intervaloVazioMs);
      }
    }
  }

  private async processar(job: Job<unknown>): Promise<void> {
    const manipulador = this.manipuladores.get(job.tipo);
    if (!manipulador) {
      await this.fila.falhar(job.id, 0, `Sem handler registrado para o tipo "${job.tipo}".`);
      return;
    }

    try {
      await manipulador(job);
      await this.fila.completar(job.id);
    } catch (erro) {
      await this.fila.falhar(job.id, this.calcularBackoff(job.tentativas), mensagemDeErro(erro));
    }
  }

  private calcularBackoff(tentativas: number): number {
    const exponencial = this.backoffBaseMs * 2 ** (tentativas - 1);
    const jitter = Math.floor(Math.random() * this.backoffBaseMs);
    return exponencial + jitter;
  }
}

function dormir(ms: number): Promise<void> {
  return new Promise((resolver) => setTimeout(resolver, ms));
}

function mensagemDeErro(erro: unknown): string {
  return erro instanceof Error ? erro.message : String(erro);
}
