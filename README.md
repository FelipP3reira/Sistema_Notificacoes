# Sistema de Notificações

Serviço de notificações multicanal — **in-app, e-mail e webhook** — com
preferências por usuário, entrega assíncrona e agrupamento. Uma notificação vira
uma entrega por canal elegível; cada canal falha e re-tenta por conta própria.

## Stack

- **Node + TypeScript** (ESM, modo estrito) + **Fastify**
- **PostgreSQL** com **Kysely** (SQL tipado, sem ORM)
- **Redis** para a fila de entrega e o pub/sub do tempo real
- **Vitest** para os testes (integração contra o Postgres)

## Como rodar

Pré-requisitos: Node 20+ e Docker.

```bash
cp .env.example .env
docker compose up -d          # Postgres na 5439, Redis na 6384
npm install
npm run migrar
npm run dev                   # servidor em http://localhost:3009
```

```bash
npm test                      # a suíte roda contra o Postgres do compose
```

O `docker compose up` cria o banco `notificacoes_teste` junto com o de trabalho.
Os testes rodam contra ele, para nunca tocar nos dados de desenvolvimento.

## Decisões

**Kysely em vez de ORM.** As queries que importam aqui — roteamento por
preferência, buffer do digest — valem mais explícitas que escondidas atrás de um
ORM. O esquema tipado (`src/db/esquema.ts`) é a fonte única das tabelas: mudar
uma coluna ali faz o compilador cobrar o ajuste em toda query.

**A config falha na subida.** Falta de `DATABASE_URL` ou `REDIS_URL` derruba o
processo no boot, não na primeira requisição. Errar cedo é mais barato.

**Idempotência no banco, não na aplicação.** `UNIQUE (usuario_id,
chave_idempotencia)` na tabela de notificações: a mesma chave nunca gera duas
notificações, mesmo sob duas chamadas simultâneas. A regra vive onde a corrida
acontece.

**A fila é reaproveitada, não plugada.** A entrega assíncrona monta sobre o
mecanismo do [Sistema de Filas](https://github.com/FelipP3reira/Sistema_Filas) —
ZSET + scripts Lua atômicos, com retry+backoff, DLQ e delayed jobs. Não plugo
BullMQ: o retry por canal e a dead-letter já vêm desse núcleo. Cada canal de uma
notificação vira um job independente, então o e-mail pode falhar e re-tentar sem
travar o in-app.

**Canais atrás de uma interface comum.** `Canal.enviar(contexto)` é o contrato;
`CanalInApp`, `CanalEmail` e `CanalWebhook` o implementam, e um `RegistroDeCanais`
mapeia nome → canal. O worker de entrega nunca conhece as implementações — pede
pelo nome. Adicionar um canal novo é registrá-lo; nada mais muda.

**Permanente vs temporária decide o retry.** O canal lança `FalhaDeEntrega` com
uma marca: um webhook `5xx` é temporário (a fila reagenda com backoff até a DLQ);
um `4xx` é permanente (insistir num payload inválido só repete o erro, então o
job completa e a entrega fica como falha). O transporte de e-mail e o cliente
HTTP são injetados, então os testes exercitam retry e assinatura HMAC sem rede.

**Preferência tem padrão explícito.** Quando o usuário nunca configurou um
par (tipo, canal), a regra é escrita, não implícita: in-app e e-mail entram por
padrão, webhook é opt-in (exige um endpoint, não faz sentido ligar sozinho).
Ausência de registro não pode virar comportamento acidental. O roteamento parte
desse padrão e sobrepõe as escolhas do usuário — opt-in liga, opt-out desliga.

**Fallback à prova de opt-out.** Se o usuário desligou todos os canais para um
tipo, a notificação ainda cai no in-app. Uma notificação não some em silêncio só
porque a configuração ficou vazia.

**In-app em tempo real por SSE + Redis pub/sub.** O canal in-app grava a
notificação e publica num canal Redis por usuário; o endpoint `GET /inapp/stream`
assina esse canal e empurra um evento a cada notificação nova. SSE em vez de
WebSocket porque o fluxo é só servidor→cliente. Cada stream usa uma conexão
Redis dedicada (o `SUBSCRIBE` bloqueia o socket) e a fecha quando o cliente
desconecta, para não vazar.

**Marcar como lida é idempotente.** O `UPDATE ... WHERE lida_em IS NULL`
preserva o momento da primeira leitura: marcar de novo não reescreve a data, e a
condição também impede marcar item de outro usuário. O aviso em tempo real é
melhor-esforço: se o publicador falhar, a notificação já está gravada e aparece
no próximo carregamento da caixa.

**Digest agrupa e-mail, não in-app.** Quando o usuário configura digest para um
tipo, o e-mail vai para um buffer em vez de virar entrega imediata; um único job
_delayed_ (que a fila já suporta) drena o buffer num resumo depois da janela. O
in-app segue em tempo real — o digest existe para não inundar a caixa de e-mail,
não para atrasar o badge. **50 notificações viram um resumo**, não 50 e-mails, e
o agendamento do dreno é idempotente por (usuário, canal): a segunda notificação
na janela não agenda outro dreno.

**Migração de um arquivo só.** Para este tamanho, `CREATE TABLE IF NOT EXISTS`
rodando na subida é mais honesto que uma ferramenta de migração com versões —
roda de novo sem quebrar e não esconde o esquema.

## Trade-offs conhecidos

- **O usuário vem de um header (`X-Usuario-Id`), não de sessão.** Este é um
  serviço de notificações; a autenticação é responsabilidade de quem o chama.
  Num deploy real ficaria atrás de um gateway que injeta a identidade.
- **O dreno do digest precisa de um worker rodando.** O job agendado só vira
  resumo quando um worker consome a fila — o mesmo worker que entrega os outros
  canais.
- **A contagem de não lidas é uma query, não um contador cacheado.** Para
  caixas muito grandes, valeria um contador incremental; no tamanho esperado, a
  query com índice basta.

## Estado

Construído em fatias, com um PR por fatia:

- [x] Bootstrap: Fastify, Kysely, Docker, migração, idempotência no esquema
- [x] Núcleo de fila (reaproveitado do Sistema de Filas) + idempotência de notificação
- [x] Canais plugáveis (in-app, e-mail, webhook) e o worker com retry por canal
- [x] Preferências (opt-in/opt-out) por tipo e canal, roteamento e fallback
- [x] Tempo real (SSE + Redis pub/sub) e marcação de lida/não lida
- [x] Digest/agrupamento (juntar num resumo em vez de inundar a caixa)
