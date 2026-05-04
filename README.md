# Agent Voice Live

Agent Voice Live é um app web/mobile local para conversar por voz em tempo real com dois agentes do Robson:

- **Lola** — identidade e backend da Lola/OpenClaw.
- **H!/Hermes** — Hermes CLI com memória, ferramentas, código e raciocínio completo.

A tela inicial tem dois cards. Ao escolher um agente, o app troca identidade visual, contexto, ferramentas, backend e histórico. Conversas, anexos e sessões são isolados por agente para evitar vazamento de contexto entre Lola e H!.

## Arquitetura

- Browser UI captura microfone em PCM 16 kHz via WebSocket e toca áudio PCM 24 kHz retornado pelo Gemini Live.
- Node/TypeScript + Express serve a UI, health endpoint, API de conversas, uploads e `/ws/live`.
- Gemini Live continua configurado com `responseModalities: [AUDIO]` somente.
- `assistantProfiles.ts` roteia cada perfil:
  - `lola`: `lolaContext.ts`, `lolaTools.ts`, `openclawBridge.ts`.
  - `hermes`: `hermesContext.ts`, `hermesTools.ts`, `hermesBridge.ts`.
- Conversas ficam em `data/conversations/<assistant>/`.
- Uploads ficam em `data/uploads/<assistant>/<conversationId>/`.

## Requisitos

- Node.js 20+
- npm
- `GEMINI_API_KEY` no `.env` local
- Para o perfil **H!/Hermes**: `hermes` CLI no PATH
- Para o perfil **Lola**: gateway OpenClaw local acessível em `OPENCLAW_URL` e token em `~/.openclaw/openclaw.json`
- Para teste no celular: HTTPS via Cloudflare quick tunnel ou equivalente

## Rodar em um comando

```bash
./run-agent-voice-live.sh
```

URL local padrão:

```txt
http://localhost:8788
```

Com Cloudflare quick tunnel:

```bash
./run-agent-voice-live.sh --tunnel
```

Wrappers legados continuam funcionando:

```bash
./run-hermes-voice-live.sh
./run-voice-live.sh
```

## Comandos manuais

```bash
npm install
npm run build
npm run start
curl http://127.0.0.1:8788/health
```

Teste estrutural do app unificado:

```bash
npm run test:agent
```

Smoke do Hermes CLI:

```bash
hermes chat -Q --source agent-voice-live --max-turns 1 -q 'Responda exatamente: HERMES_BRIDGE_OK'
```

## Variáveis de ambiente

Crie `.env` a partir de `.env.example`. Não commitar `.env`.

```env
PORT=8788
HOST=0.0.0.0
GEMINI_API_KEY=your_gemini_api_key_here
GEMINI_MODEL=gemini-live-2.5-flash-preview
GEMINI_VOICE_NAME=Charon
LOLA_GEMINI_VOICE_NAME=Aoede
LOG_LEVEL=info
HERMES_BACKEND=cli
HERMES_CLI=hermes
HERMES_SOURCE=agent-voice-live
HERMES_MAX_TURNS=90
HERMES_TIMEOUT_MS=300000
HERMES_CLI_YOLO=false
HERMES_API_URL=http://127.0.0.1:8642/v1
HERMES_API_KEY=
HERMES_MODEL=hermes-agent
LOLA_WORKSPACE=/Users/lolaclawdbot/lola
OPENCLAW_URL=http://127.0.0.1:18789
OPENCLAW_MODEL=openclaw
```

Notas:

- `GEMINI_VOICE_NAME=Charon` controla a voz do H!/Hermes.
- `LOLA_GEMINI_VOICE_NAME=Aoede` controla a voz da Lola.
- Mantenha `responseModalities: [AUDIO]`; não usar áudio+texto juntos no Gemini Live.

## Teste no celular

1. Rode `./run-agent-voice-live.sh --tunnel`.
2. Abra a URL HTTPS do Cloudflare no celular.
3. Escolha **Lola** ou **H!/Hermes** na tela inicial.
4. Toque em **+ Nova Conversa**.
5. Toque em **Conectar**, permita microfone e fale.

## Troubleshooting

- `GEMINI_API_KEY ausente`: adicione a chave no `.env` e reinicie.
- Microfone no celular não abre: use o túnel HTTPS, não HTTP local.
- Gemini conecta mas não fala: confira quota/modelo e mantenha `responseModalities: [AUDIO]`.
- Lola não responde tool call: confirme OpenClaw gateway em `OPENCLAW_URL` e token local.
- H!/Hermes não responde tool call: rode o smoke do Hermes CLI acima.
- Quick tunnel cai: o Cloudflare gratuito oscila; gere outro link se necessário.
