# GenAI

Microservico interno para gerar texto usando `opencode run` por baixo, com API HTTP simples, autenticacao por API key e auditoria de metadados no MongoDB.

## Desenvolvimento

```bash
pnpm install
pnpm dev
```

## Variaveis

O `docker-compose.yml` possui defaults suficientes para interpolacao e build.

Para producao, copie `.env.example` para `.env` e ajuste principalmente `GENAI_API_KEY_PEPPER`.

Neste host, o MongoDB existente exige autenticacao. Foi criado um usuario limitado ao banco `genai` e um `.env` local com `MONGODB_URI` autenticada. Para rodar o servico neste host, mantenha esse `.env`. O arquivo `.env` e ignorado pelo Git.

`OPENCODE_DATA_HOST_PATH` deve apontar para o diretorio de dados do `opencode` no host. Neste host, o proprio `opencode` informou que as credenciais ficam em `/home/burgos/.local/share/opencode/auth.json`, entao o valor recomendado e:

```env
OPENCODE_DATA_HOST_PATH=/home/burgos/.local/share/opencode
OPENCODE_CONFIG_HOST_PATH=/home/burgos/.config/opencode
OPENCODE_CACHE_HOST_PATH=/home/burgos/.cache/opencode
OPENCODE_STATE_HOST_PATH=/home/burgos/.local/state/opencode
```

## Criar API Key

Com o servico rodando via Docker Compose, crie keys a partir do host com:

```bash
pnpm create-api-key planika "Planika"
```

O script detecta que esta fora do container e executa automaticamente:

```bash
docker compose exec -T genai node dist/scripts/create-api-key.js planika "Planika"
```

O comando imprime a key uma unica vez. Salve-a no secret/env da aplicacao consumidora.

## Listar API Keys

```bash
pnpm list-api-keys
```

O script detecta que esta fora do container e executa automaticamente a listagem dentro do container `genai`.

Campos sensiveis como `keyHash` e a API key original nao sao exibidos.

## Relatorio De Uso

```bash
pnpm usage-report
```

Por padrao, mostra os ultimos 30 dias. O script detecta que esta fora do container e executa automaticamente o relatorio dentro do container `genai`.

Filtros:

```bash
pnpm usage-report -- --days 7
pnpm usage-report -- --app dndicas
pnpm usage-report -- --from 2026-06-01 --to 2026-06-16
```

O relatorio mostra resumo geral, uso por app e uso por app/modelo com:

- requests
- sucessos
- falhas
- taxa de sucesso
- tokens de input/output/total
- custo em USD quando retornado pelo `opencode`
- latencia media
- ultimo uso da API key

## Testar Generate

Configure no `.env` local:

```env
GENAI_TEST_BASE_URL=https://genai.nandoburgos.dev
GENAI_TEST_API_KEY=genai_xxx
```

Com payload JSON completo:

```bash
pnpm test-generate -- '{"prompt":"Responda apenas com: GenAI funcionando","metadata":{"app":"script-test","feature":"generate-smoke-test"}}'
```

Com atalho de prompt simples:

```bash
pnpm test-generate -- "Responda apenas com: GenAI funcionando"
```

## Endpoint

```http
POST /generate
Authorization: Bearer genai_xxx
Content-Type: application/json
```

```json
{
  "prompt": "Explique RAG em uma frase.",
  "metadata": {
    "app": "planika",
    "feature": "help-text"
  }
}
```

## Prompt Guard

Every request is wrapped with an internal GenAI execution guard before being sent to `opencode run`.

The guard instructs the model to avoid tools, skills, MCP servers, shell commands, file access, network access, and opencode session operations. The model should only answer the user's prompt with plain text.

This is a prompt-level guard, not a technical sandbox. The service still runs `opencode` without dangerous permission flags.

## Opencode Serve

The service starts a local `opencode serve` process inside the container and sends requests through the local opencode HTTP API.

The original target was `opencode run --attach`; in the current CLI version, attached runs connect but do not return the JSON event output needed by GenAI. The HTTP API exposed by `opencode serve` returns the assistant text, tokens, and cost reliably.

The server listens only on `127.0.0.1:4096` inside the container and is not published through Docker or Nginx.

Relevant envs:

```env
OPENCODE_SERVER_ENABLED=true
OPENCODE_SERVER_HOST=127.0.0.1
OPENCODE_SERVER_PORT=4096
OPENCODE_SERVER_URL=http://127.0.0.1:4096
OPENCODE_SERVER_START_TIMEOUT_MS=15000
```

Mais detalhes:

- `docs/implementation-plan.md`
- `docs/consumer-guide.md`
