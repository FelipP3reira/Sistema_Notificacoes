import type { Canal as NomeCanal, Notificacao } from '../dominio/tipos.js';

export interface ContextoDeEntrega {
  entregaId: number;
  notificacao: Notificacao;
  // Onde entregar depende do canal: e-mail do usuário, URL do webhook, etc.
  // Vem resolvido para o canal não precisar conhecer o banco.
  destino: string;
}

// Falha do canal: `permanente` decide se a fila deve re-tentar ou desistir na
// hora. Um webhook 500 é temporário; um 400 (payload inválido) é permanente.
export class FalhaDeEntrega extends Error {
  constructor(
    mensagem: string,
    readonly permanente: boolean,
  ) {
    super(mensagem);
    this.name = 'FalhaDeEntrega';
  }
}

/**
 * O contrato comum. Cada canal implementa `enviar`; lançar `FalhaDeEntrega`
 * sinaliza para a fila re-tentar (ou não). Sucesso é retornar sem lançar.
 */
export interface Canal {
  readonly nome: NomeCanal;
  enviar(contexto: ContextoDeEntrega): Promise<void>;
}
