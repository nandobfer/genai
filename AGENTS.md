# AGENTS.md

## Proposito Do Projeto

`genai` e um microservico interno para centralizar geracao de texto por IA usando uma conta autenticada do `opencode`, sem expor chaves dos providers diretamente para as aplicacoes consumidoras.

O servico fornece uma API HTTP simples, autenticacao por API key interna, auditoria de metadados no MongoDB e relatorios de uso por aplicacao.

## Arquitetura Atual

- Fastify expoe a API principal em `POST /generate` na porta `4007`.
- MongoDB armazena `api_keys`, `runs` e `usage_daily`.
- `opencode serve` roda como processo filho do `genai` dentro do container.
- `opencode serve` escuta somente em `127.0.0.1:4096` dentro do container.
- O adapter usa a API HTTP local do `opencode serve`, nao a API publica do `genai`.
- A porta `4096` nunca deve ser publicada no Docker nem no Nginx.
- O dominio publico atual e `https://genai.nandoburgos.dev`, apontando para `127.0.0.1:4007` no host.

Fluxo principal:

```txt
apps internas
  -> genai /generate
    -> opencode serve local API
      -> provider Google/Gemini via opencode
```

## Regras De Seguranca Obrigatorias

- NUNCA commitar `.env`, API keys, Mongo URI com senha, OAuth tokens ou arquivos montados do `opencode`.
- NUNCA imprimir secrets, hashes de API key, tokens OAuth ou URI autenticada em logs, docs ou respostas.
- NUNCA expor `opencode serve` publicamente.
- NUNCA publicar a porta `4096` em Docker/Nginx.
- NUNCA remover ou contornar o `GENAI_EXECUTION_GUARD`.
- NUNCA salvar prompt completo ou resposta completa por padrao.
- NUNCA usar `--dangerously-skip-permissions`.
- NUNCA aumentar `MAX_CONCURRENCY` sem validacao explicita.
- NUNCA chamar IA real em testes automatizados.
- NUNCA rodar `pnpm test-generate` sem intencao explicita, pois consome quota/custo real.

## Prompt Guard

Todo prompt enviado ao provider deve passar por `buildPrompt()` em `src/utils/text.ts`.

Regras:

- O `GENAI_EXECUTION_GUARD` deve envolver todo prompt enviado ao `opencode`.
- O campo `system` da aplicacao deve ficar abaixo do guard interno.
- Se o guard mudar, atualizar os testes em `test/text.test.ts`.
- O guard instrui a IA a nao usar tools, skills, MCP, comandos shell, arquivos, rede ou operacoes de sessao do opencode.
- O guard e protecao em nivel de prompt, nao uma sandbox tecnica.

## Convencoes De Codigo

- O projeto usa TypeScript ESM; imports locais devem usar extensao `.js`.
- Preferir alteracoes pequenas, explicitas e testaveis.
- Usar Zod para validacao de env e payload HTTP.
- Manter tipos de banco em `src/db/mongo.ts`.
- Manter tipos de providers em `src/providers/types.ts`.
- Manter integracoes externas isoladas em `src/providers`.
- Manter regra de negocio de geracao em `src/runs/service.ts`.
- Manter agregacoes e relatorios em `src/reports` quando forem testaveis sem I/O.
- Evitar colocar regra de negocio em scripts operacionais.
- Usar `execa` com argumentos em array quando executar comandos.
- Se usar `opencode run` diretamente, manter `stdin: 'ignore'`; sem isso o processo pode ficar pendurado.

## API HTTP

Endpoint principal:

```http
POST /generate
```

Response publica deve preservar:

```ts
{
  id: string;
  model: string;
  text: string;
  usage: {
    inputTokens: number | null;
    outputTokens: number | null;
    totalTokens: number | null;
  };
  costUsd: number | null;
  latencyMs: number;
}
```

Regras:

- Auth e feita por API key no header `Authorization: Bearer genai_xxx`.
- O app real para auditoria e permissoes vem da API key, nao de `metadata.app`.
- `metadata.app` e `metadata.feature` sao informativos e uteis para auditoria funcional.
- Erros controlados devem usar envelope `{ error: { code, message, requestId? } }`.
- Rate limit pode retornar `429` no formato padrao do Fastify Rate Limit.
- `temperature` e `maxOutputTokens` existem na interface, mas o adapter atual ainda nao garante aplicacao desses parametros.

## MongoDB E Auditoria

Colecoes principais:

- `api_keys`
- `runs`
- `usage_daily`

Regras:

- `api_keys.keyHash` armazena apenas hash; nunca armazenar API key em texto puro.
- `runs` deve registrar status, previews, hashes, usage, cost, latencia, erro e `opencodeSessionId` quando disponivel.
- `usage_daily` deve agregar requests, sucessos, falhas, tokens, custo e latencia.
- Nao persistir prompt completo nem resposta completa por padrao.
- Se mudar schema logico, atualizar `usage-report`, testes e docs.

## Integracao Com Opencode

Arquivos principais:

- `src/providers/opencode-server.ts`
- `src/providers/opencode.ts`

Regras:

- `opencode serve` deve iniciar antes do Fastify aceitar requests.
- Readiness esperado: `GET /global/health` no server local.
- O adapter usa a API local:
  - `POST /session?directory=/app/workdir`
  - `POST /session/{sessionID}/message?directory=/app/workdir`
- O provider/model atual validado e `google/gemini-2.5-flash`.
- `OPENCODE_SERVER_HOST` deve permanecer `127.0.0.1`.
- `OPENCODE_SERVER_URL` deve apontar para `http://127.0.0.1:4096` dentro do container.
- Nao usar a API HTTP do `opencode serve` fora do container.
- `opencode run --attach` foi testado e, na versao atual, conecta mas nao retorna os eventos JSON necessarios; nao reverter para esse caminho sem revalidar.

## Scripts Operacionais

Scripts ficam em `scripts/*.ts`.

Scripts que precisam acessar MongoDB devem seguir o padrao wrapper host/container:

- Fora do container: executar `docker compose exec -T genai node dist/scripts/<script>.js ...args`.
- Dentro do container: executar diretamente usando `MONGODB_URI` e demais envs do servico.

Scripts existentes:

- `pnpm create-api-key <appId> [name]`
- `pnpm list-api-keys`
- `pnpm usage-report -- [--days N] [--from YYYY-MM-DD --to YYYY-MM-DD] [--app appId]`
- `pnpm test-generate -- <payload-json-ou-prompt>`

Regras:

- Nao imprimir secrets.
- Nao imprimir `keyHash`.
- Preferir `console.table` para listagens e relatorios.
- `test-generate` faz chamada real e consome quota/custo; usar apenas quando apropriado.

## Testes E Verificacao

Sempre rodar antes de considerar uma alteracao concluida:

```bash
pnpm build
pnpm test
```

Se mexer em Docker, env, startup, provider, `opencode`, Nginx/porta ou runtime:

```bash
docker compose up --build -d
curl -s --fail http://127.0.0.1:4007/health
```

Quando houver intencao explicita de validar IA real:

```bash
pnpm test-generate -- "Responda apenas com: GenAI funcionando"
pnpm usage-report -- --days 1 --app system
```

Testes automatizados devem mockar providers/colecoes quando possivel. Nao depender de credenciais reais, rede externa ou IA real em Vitest.

## Documentacao

Manter sincronizados quando alterar API, env, scripts, Docker, provider, resposta de `/generate`, auth, prompt guard ou relatorios:

- `README.md`
- `docs/consumer-guide.md`
- `docs/implementation-plan.md`
- `.env.example`
- `AGENTS.md`

## Deploy E Infra

- Porta do `genai` no host: `127.0.0.1:4007:4007`.
- Porta interna do `opencode serve`: `127.0.0.1:4096`, nao publicada.
- MongoDB usa usuario limitado ao banco `genai`.
- O container monta diretorios do `opencode` do host:
  - data: `/home/burgos/.local/share/opencode`
  - config: `/home/burgos/.config/opencode`
  - cache: `/home/burgos/.cache/opencode`
  - state: `/home/burgos/.local/state/opencode`
- O container roda com `HOME=/home/node` para o `opencode` resolver paths corretamente.

## Armadilhas Conhecidas

- `expose` no Docker Compose nao basta para Nginx no host; usar `ports: 127.0.0.1:4007:4007`.
- Montar apenas `auth.json` nao basta; o provider Google depende tambem de config/cache/state do `opencode`.
- `opencode run` via `execa` precisa `stdin: 'ignore'` para nao ficar pendurado.
- `opencode run --attach` nao retornou JSON util na versao atual; a API HTTP local do `opencode serve` retorna texto, tokens e custo corretamente.
- `usage` e `costUsd` podem ser `null` se o provider/modelo nao retornar dados.
- Aumentar concorrencia pode causar throttling ou comportamento ruim com contas OAuth/plans humanos.
- O guard reduz risco comportamental, mas nao substitui isolamento tecnico.
