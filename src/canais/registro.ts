import type { Canal as NomeCanal } from '../dominio/tipos.js';
import type { Canal } from './canal.js';

/**
 * O mapa dos canais disponíveis. Adicionar um canal novo é registrar aqui — o
 * worker de entrega nunca conhece as implementações concretas, só pede pelo
 * nome. É o que torna os canais plugáveis de verdade.
 */
export class RegistroDeCanais {
  private readonly canais = new Map<NomeCanal, Canal>();

  registrar(canal: Canal): this {
    this.canais.set(canal.nome, canal);
    return this;
  }

  obter(nome: NomeCanal): Canal {
    const canal = this.canais.get(nome);
    if (!canal) {
      throw new Error(`Canal "${nome}" não registrado.`);
    }
    return canal;
  }

  tem(nome: NomeCanal): boolean {
    return this.canais.has(nome);
  }
}
