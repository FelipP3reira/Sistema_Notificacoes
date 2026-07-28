import { type Canal, type ContextoDeEntrega, FalhaDeEntrega } from './canal.js';

export interface EmailEnviado {
  para: string;
  assunto: string;
  corpo: string;
}

// O transporte de e-mail é abstraído: em produção seria SMTP/SES; nos testes e
// em desenvolvimento é este fake, que só guarda o que "enviou". Trocar o
// transporte não toca no canal.
export interface TransporteEmail {
  enviar(email: EmailEnviado): Promise<void>;
}

export class TransporteFake implements TransporteEmail {
  readonly enviados: EmailEnviado[] = [];
  // Para exercitar o retry: falha as primeiras N vezes, depois entrega.
  private falhasRestantes: number;

  constructor(falhasIniciais = 0) {
    this.falhasRestantes = falhasIniciais;
  }

  async enviar(email: EmailEnviado): Promise<void> {
    if (this.falhasRestantes > 0) {
      this.falhasRestantes -= 1;
      throw new FalhaDeEntrega('servidor de e-mail temporariamente fora', false);
    }
    this.enviados.push(email);
  }
}

export class CanalEmail implements Canal {
  readonly nome = 'email' as const;

  constructor(private readonly transporte: TransporteEmail) {}

  async enviar(contexto: ContextoDeEntrega): Promise<void> {
    await this.transporte.enviar({
      para: contexto.destino,
      assunto: contexto.notificacao.titulo,
      corpo: contexto.notificacao.corpo,
    });
  }
}
