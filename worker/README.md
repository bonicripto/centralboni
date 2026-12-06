# Centralboni — API do cofre (Cloudflare Worker + Neon)

API mínima entre o site estático (GitHub Pages) e o Postgres no Neon. O app
não pode guardar a connection string do banco — só este Worker tem acesso
a ela, como segredo. O Worker nunca recebe a senha mestra, nunca
descriptografa nada e nunca registra o conteúdo do blob.

## Rotas

- `GET /vault?vault_id=<hex 64>` → `200 {blob, updated_at}` ou `404 {error: "not_found"}`
- `POST /vault` com `{vault_id, blob: {salt, iv, ct}, updated_at}` → `200 {ok: true}`
- Upsert com última escrita vencendo (igual ao PostgREST anterior). Validação:
  `vault_id` tem que ser hex de 64 caracteres (saída do PBKDF2 da senha),
  `blob` tem que ter `salt`/`iv`/`ct` não vazios, `updated_at` tem que ser número.

## Segurança

Igual ao desenho anterior (chave anon do Supabase): o endpoint é público por
desenho. A proteção real é (1) o `vault_id`, impossível de adivinhar, e (2) a
criptografia AES-GCM do blob, que só abre com a senha mestra no navegador.
CORS: só `https://bonicripto.github.io` (+ localhost em dev).

## Desenvolvimento

```sh
cd worker
npm install
npm test        # node --test, sem banco e sem rede (SQL falso injetado)
npm run typecheck
```

## Deploy (passo a passo completo em `../MIGRACAO-NEON.md`)

1. Criar o projeto Neon `centralboni` (conta bonellando, região São Paulo,
   plano Free) e rodar `sql/01-vaults.sql` no SQL Editor.
2. Configurar o segredo no Worker (nunca commitar):
   `wrangler secret put DATABASE_URL` — colar a **pooled** connection string
   do projeto Neon (termina em `-pooler...`).
3. `npm install && npx wrangler deploy` — anotar a URL do Worker
   (`https://centralboni-vault.<subdominio>.workers.dev`).
4. Build do site com `VITE_VAULT_API_URL=<URL do Worker>`, copiar `dist/`
   para `docs/`, commit + push em `main` (GitHub Pages serve `docs/`).

## Como o cofre chega ao Neon (não há seed por SQL)

O `vault_id` é derivado da senha mestra (PBKDF2 100k, salt fixo
`centralboni-vault-id-v1`) — sem a senha, ninguém sabe qual é o ID, então
não dá para inserir o blob por SQL. O seed é orgânico: depois do deploy,
o Vítor abre o site no Chrome dele (que tem a cópia local das 65 contas),
desbloqueia com a senha mestra e o app empurra o cofre local para o Neon
sozinho (o mesmo comportamento de antes: ao abrir pelo cofre local, ele
sincroniza para a nuvem; o botão "Salvar na nuvem" faz o mesmo na hora).
Conferir no SQL Editor: `SELECT vault_id, updated_at FROM vaults;` — tem
que ter 1 linha. Só então testar no celular: abrir o endereço novo,
desbloquear com a mesma senha — o cofre vem do Neon com as 65 contas.
