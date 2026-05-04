# Lola Voice Live (MVP)

MVP de conversa por voz em tempo real (PT-BR) com **frontend web mobile** + **backend Node/TypeScript**, usando **Gemini Live API**.

## Requisitos

- Node.js 20+
- npm
- Chave Gemini API (`GEMINI_API_KEY`)
- Para celular: túnel HTTPS (Cloudflare Tunnel ou ngrok)

## Setup rápido

```bash
cd /Users/lolaclawdbot/lola/lola-voice-live
npm install
cp .env.example .env
# edite .env e preencha GEMINI_API_KEY
npm run dev
```

Servidor local padrão: `http://localhost:8787`
Healthcheck: `http://localhost:8787/health`

## Scripts

- `npm run dev` → desenvolvimento com hot reload (`tsx watch`)
- `npm run build` → compila TypeScript para `dist/`
- `npm run start` → executa build em produção (`node dist/server.js`)

## Fluxo de uso (celular)

1. Suba o servidor com `npm run dev`.
2. Em outro terminal, crie túnel HTTPS:

### Opção A — Cloudflare quick tunnel
```bash
cloudflared tunnel --url http://localhost:8787
```

### Opção B — ngrok
```bash
ngrok http 8787
```

3. Abra a URL `https://...` no celular.
4. Toque em **Conectar**.
5. Permita microfone.
6. Segure **Segure para falar** e solte para encerrar o turno.

## Variáveis de ambiente

Veja `.env.example`:

- `PORT` (default `8787`)
- `HOST` (default `0.0.0.0`)
- `GEMINI_API_KEY` (**obrigatória** para live)
- `GEMINI_MODEL` (default `gemini-live-2.5-flash-preview`)
- `ALLOWED_ORIGIN` (reservado; não necessário em same-origin)
- `LOG_LEVEL` (`info` por padrão)

> Segurança: não commitar `.env` nem segredos.

## Troubleshooting

### 1) Microfone não abre no celular
- Use **HTTPS** (não HTTP local).
- Confira permissões de microfone do navegador.
- No iOS, teste Safari atualizado.

### 2) `server.error` dizendo API key ausente
- Verifique se `.env` existe e possui `GEMINI_API_KEY` válida.
- Reinicie `npm run dev` após alterar env.

### 3) Conecta mas não responde áudio
- Verifique quota/modelo da Gemini API.
- Troque `GEMINI_MODEL` para um modelo Live disponível no seu projeto.
- Confira logs no terminal do backend.

### 4) Latência alta
- Teste em Wi‑Fi estável.
- Feche apps pesados no celular/computador.
- Mantenha chunks curtos (já configurado no app).

## Smoke check local

```bash
npm install
npm run build
npm run dev
# abrir http://localhost:8787 e validar UI/health
```

