# GenAI Implementation Plan

## Objetivo

Criar o microservico interno `genai` para centralizar requisicoes de IA usando `opencode run`, com provider inicial Google/Gemini.

O servico sera consumido por outras aplicacoes internas que hoje usam o SDK do Gemini diretamente. A migracao das aplicacoes consumidoras nao faz parte desta entrega; cada aplicacao adotara o `genai` em seu proprio ritmo.

## Stack Recomendada

- Node.js
- TypeScript
- Fastify
- MongoDB
- Docker
- `opencode run --format json`

## Decisoes Da V1

- API propria e simples.
- Endpoint principal: `POST /generate`.
- Resposta sincrona.
- Servico apenas interno entre containers.
- Autenticacao por API key interna.
- Sem JWT na V1.
- Sem dashboard.
- Sem Soketi.
- Sem MinIO.
- Sem streaming na V1.
- Persistencia apenas de metadados.
- Provider inicial: Google via `opencode`.
- Modelo default: `google/gemini-2.5-flash`.
- O modelo pode ser sobrescrito por request.
- O `opencode` dentro do container deve usar uma conta Google ja autenticada no host via volume.

## Infraestrutura Existente

Containers relevantes identificados:

- `mongodb`: MongoDB existente, disponivel na network `mongodb-network`.
- `mysql-server`: existente, mas nao recomendado para logs flexiveis de IA.
- `soketi`: fora do escopo da V1.
- `minio`: fora do escopo da V1.

Decisao:

- Reutilizar o container `mongodb`.
- Conectar o container `genai` a `mongodb-network`.
- Usar porta interna sugerida `4007`.
- Nao usar MySQL, Soketi ou MinIO na V1.
- O MongoDB existente exige autenticacao; usar usuario limitado ao banco `genai`, nao usuario root.

## Configuracao Do Opencode

O container `genai` nao deve receber chave de API do Google diretamente.

Em vez disso:

- O host deve manter o `opencode` ja autenticado com a conta Google desejada.
- O container deve montar o diretorio de dados/autenticacao do `opencode` do host via volume.
- Neste host, `opencode providers list` informou que as credenciais ficam em `/home/burgos/.local/share/opencode/auth.json`.
- O Docker deve manter o diretorio parametrizavel para permitir ajustes futuros.

Variavel sugerida para o futuro compose/deploy:

```env
OPENCODE_DATA_HOST_PATH=/home/burgos/.local/share/opencode
```

Exemplo conceitual, ainda nao definitivo:

```yaml
volumes:
  - ${OPENCODE_DATA_HOST_PATH}:/home/node/.local/share/opencode
```

Esse path foi descoberto com:

```bash
opencode debug paths
opencode providers list
```

O comando `opencode providers list` mostrou explicitamente:

```txt
Credentials ~/.local/share/opencode/auth.json
```

O volume com credenciais pode precisar de escrita porque o `opencode` pode persistir sessoes ou atualizar tokens. Depois da validacao real, avaliar se e possivel endurecer esse mount para read-only.

## Variaveis De Ambiente

```env
PORT=4007
MONGODB_URI=mongodb://genai:<password>@mongodb:27017/genai?authSource=genai
GENAI_API_KEY_PEPPER=change-me
OPENCODE_DEFAULT_MODEL=google/gemini-2.5-flash
OPENCODE_WORKDIR=/app/workdir
OPENCODE_SERVER_ENABLED=true
OPENCODE_SERVER_HOST=127.0.0.1
OPENCODE_SERVER_PORT=4096
OPENCODE_SERVER_URL=http://127.0.0.1:4096
OPENCODE_SERVER_START_TIMEOUT_MS=15000
OPENCODE_DATA_HOST_PATH=/home/burgos/.local/share/opencode
OPENCODE_CONFIG_HOST_PATH=/home/burgos/.config/opencode
OPENCODE_CACHE_HOST_PATH=/home/burgos/.cache/opencode
OPENCODE_STATE_HOST_PATH=/home/burgos/.local/state/opencode
REQUEST_TIMEOUT_MS=120000
MAX_CONCURRENCY=1
MAX_PROMPT_CHARS=50000
LOG_PREVIEW_CHARS=500
```

## API Principal

### `POST /generate`

Request minimo:

```json
{
  "prompt": "Explique o que e RAG em termos simples."
}
```

Request completo:

```json
{
  "prompt": "Explique o que e RAG em termos simples.",
  "model": "google/gemini-2.5-flash",
  "system": "Voce e um assistente tecnico.",
  "temperature": 0.7,
  "maxOutputTokens": 2048,
  "metadata": {
    "app": "planika",
    "feature": "help-text"
  }
}
```

Campos:

- `prompt`: texto principal enviado para a IA. Obrigatorio.
- `model`: modelo a usar. Opcional. Se ausente, usar `OPENCODE_DEFAULT_MODEL`.
- `system`: instrucao de sistema opcional.
- `temperature`: temperatura opcional, se suportada pelo adapter.
- `maxOutputTokens`: limite opcional de saida, se suportado pelo adapter.
- `metadata`: objeto livre para rastreabilidade da aplicacao consumidora.

Response de sucesso:

```json
{
  "id": "run_abc123",
  "model": "google/gemini-2.5-flash",
  "text": "RAG significa Retrieval-Augmented Generation...",
  "usage": {
    "inputTokens": null,
    "outputTokens": null,
    "totalTokens": null
  },
  "latencyMs": 1234
}
```

Observacao:

- `usage` deve existir na resposta, mas os valores podem ser `null` enquanto o adapter nao conseguir extrair tokens de forma confiavel do `opencode`.

## Autenticacao

Usar API key interna via header:

```http
Authorization: Bearer genai_xxx
```

Cada aplicacao consumidora deve ter sua propria key.

Regras:

- Armazenar apenas hash da key no MongoDB.
- Nunca persistir a key em texto puro.
- Permitir desabilitar uma key.
- Permitir restringir modelos por key no futuro.
- Atualizar `lastUsedAt` a cada uso valido.

JWT nao sera usado na V1 porque o consumo sera app-to-app, interno entre containers.

## MongoDB

### Colecao `api_keys`

Campos:

- `appId`
- `name`
- `keyHash`
- `enabled`
- `allowedModels`
- `createdAt`
- `lastUsedAt`

### Colecao `runs`

Campos:

- `requestId`
- `appId`
- `model`
- `provider`
- `status`
- `startedAt`
- `finishedAt`
- `latencyMs`
- `inputPreview`
- `outputPreview`
- `inputHash`
- `outputHash`
- `usage`
- `errorCode`
- `errorMessage`
- `opencodeSessionId`

### Colecao `usage_daily`

Campos:

- `appId`
- `model`
- `date`
- `requests`
- `successes`
- `failures`
- `totalLatencyMs`
- `inputTokens`
- `outputTokens`
- `totalTokens`

## Privacidade E Auditoria

Na V1, persistir apenas metadados.

Regras:

- Nao salvar prompt completo.
- Nao salvar resposta completa.
- Salvar apenas previews curtos configuraveis.
- Salvar hash do input e do output para rastreabilidade.
- Permitir configurar tamanho dos previews via `LOG_PREVIEW_CHARS`.
- Considerar TTL futuro para limpeza automatica dos logs.

## Adapter Opencode

Criar uma camada isolada responsavel por falar com o `opencode`.

Arquivo sugerido:

```txt
src/providers/opencode.ts
```

Responsabilidades:

- Montar o prompt final a partir de `system` e `prompt`.
- Aplicar modelo default quando `model` nao for informado.
- Executar `opencode run --format json --model <model> <prompt>`.
- Capturar `stdout` e `stderr`.
- Interpretar eventos JSON emitidos pelo `opencode`.
- Extrair o texto final.
- Extrair usage/tokens se disponivel.
- Aplicar timeout.
- Normalizar erros.

Antes de chamar o `opencode`, o prompt final deve ser envolvido por um guard interno do `genai`. Esse guard instrui o modelo a nao usar tools, skills, MCP, comandos shell, acesso a arquivos, rede ou operacoes de sessao do opencode. A resposta deve ser apenas texto.

Esse guard e uma protecao em nivel de prompt, nao uma sandbox tecnica.

Execucao conceitual:

```bash
opencode serve --hostname 127.0.0.1 --port 4096
```

Depois que o servidor esta de pe, o adapter usa a API local do `opencode serve`:

```txt
POST /session?directory=/app/workdir
POST /session/{sessionID}/message?directory=/app/workdir
```

O objetivo inicial era usar `opencode run --attach`, mas nesta versao do CLI esse comando conecta ao servidor sem retornar os eventos JSON necessarios para o `genai`. A API HTTP local retorna texto, tokens e custo de forma confiavel.

O `opencode serve` deve ficar acessivel apenas dentro do container, em `127.0.0.1`. A porta `4096` nao deve ser publicada no Docker nem no Nginx.

Regras de seguranca:

- Usar `spawn`, nao shell string.
- Passar argumentos como array.
- Nao interpolar input do usuario em comando shell.
- Nao usar `--dangerously-skip-permissions`.
- Usar diretorio de execucao isolado.
- Aplicar timeout obrigatorio.
- Limitar tamanho do prompt.

## Concorrencia

Na V1, usar fila em memoria.

Configuracao inicial:

```env
MAX_CONCURRENCY=1
```

Motivos:

- Evitar varias execucoes simultaneas contra a mesma conta Google.
- Reduzir chance de throttling.
- Tornar falhas mais previsiveis.

Se houver necessidade futura de multiplas instancias ou maior volume, migrar a fila para MongoDB ou Redis.

## Erros Padronizados

Formato:

```json
{
  "error": {
    "code": "OPENCODE_TIMEOUT",
    "message": "The AI request timed out.",
    "requestId": "run_abc123"
  }
}
```

Codigos iniciais:

- `UNAUTHORIZED`
- `VALIDATION_ERROR`
- `PROMPT_TOO_LARGE`
- `MODEL_NOT_ALLOWED`
- `OPENCODE_TIMEOUT`
- `OPENCODE_FAILED`
- `INTERNAL_ERROR`

## Docker

Artefatos esperados:

- `Dockerfile`
- `docker-compose.yml` ou instrucoes equivalentes de deploy

Requisitos:

- Rodar o app Node.js.
- Ter o binario `opencode` disponivel dentro do container.
- Montar a configuracao autenticada do `opencode` do host via volume.
- Conectar a `mongodb-network`.
- Expor a porta interna `4007` apenas quando necessario.

## Testes

Usar Vitest.

Cobrir:

- Autenticacao por API key.
- Validacao de request.
- Uso do modelo default.
- Sobrescrita de modelo por request.
- Limite de tamanho do prompt.
- Adapter `opencode` mockado.
- Timeout do adapter.
- Normalizacao de resposta.
- Normalizacao de erro.
- Registro de metadados no MongoDB.

## Entrega Da V1

1. Criar projeto Node.js com TypeScript.
2. Configurar Fastify.
3. Configurar MongoDB.
4. Implementar auth por API key.
5. Implementar `POST /generate`.
6. Implementar adapter `opencode`.
7. Implementar fila em memoria com concorrencia configuravel.
8. Implementar persistencia de metadados.
9. Implementar Dockerfile/deploy.
10. Implementar testes com Vitest.
11. Criar documentacao de consumo para as aplicacoes internas.

## Fora Do Escopo Da V1

- Streaming.
- Dashboard.
- Soketi.
- MinIO.
- JWT.
- Billing.
- Compatibilidade completa com Gemini SDK.
- Migracao automatica das aplicacoes existentes.
- Multi-provider avancado.
