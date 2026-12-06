# Centralboni — migração do cofre: Lovable Cloud → Neon (Worker)

Branch: `migracao-neon` (a partir de `main`). Código pronto; falta o passo
de navegador (Neon + Worker + deploy). Nada aqui pede a senha mestra em
momento nenhum.

## O que muda e o que NÃO muda

- **Muda só o transporte do cofre.** Antes: `fetch` direto ao PostgREST do
  Supabase da Lovable (`VITE_SUPABASE_URL` + anon key). Agora: `fetch` a um
  Cloudflare Worker (`VITE_VAULT_API_URL`), que fala com o Postgres no Neon.
- **Não muda nada do resto:** criptografia AES-GCM e derivação da chave
  (PBKDF2 150k) e do vault_id (PBKDF2 100k, salt `centralboni-vault-id-v1`),
  desbloqueio, abas, marcadores, localStorage, botão "Salvar na nuvem",
  textos da interface. O blob `{salt, iv, ct}` continua opaco — o Worker
  nunca vê a senha nem as contas.
- **O endereço antigo (`centralboni.lovable.app`) não é tocado.** O site novo
  (`bonicripto.github.io/centralboni`) passa a usar o Neon.

## Por que Worker + Neon (e não outra coisa)

- O site é estático no GitHub Pages: não pode guardar connection string do
  Postgres. Uma API mínima na frente do banco é obrigatória.
- O Neis já usa Cloudflare Worker exatamente para isso (`POST /api/orders`,
  sem servidor no Pages) — padrão provado neste workspace, e o Vítor já
  escolheu Cloudflare para hospedagem pesada.
- O driver `@neondatabase/serverless` fala HTTPS, que funciona dentro do
  Worker sem Hyperdrive/TCP.
- A connection string vive como segredo do Worker (`DATABASE_URL`) — nunca
  no repo, nunca no bundle do site.
- Modelo de segurança idêntico ao anterior (anon key): endpoint público por
  desenho; a proteção é o `vault_id` (256 bits, impossível de adivinhar) +
  a criptografia do blob.

## Por que NÃO há seed do blob por SQL

O `vault_id` é derivado da senha mestra — sem a senha, ninguém sabe qual é
o ID, então não dá para inserir o blob por SQL. **O seed é orgânico** (o app
já faz isso sozinho): depois do deploy, o Vítor abre o site no Chrome dele
(que tem a cópia local das 65 contas), desbloqueia com a senha mestra e o
app empurra o cofre local para o Neon (ao abrir pelo cofre local ele
sincroniza para a nuvem; o botão "Salvar na nuvem" faz o mesmo na hora).
Ver passo 4 abaixo.

## Checklist — passo de navegador (ordem exata)

### 1. Neon — criar o projeto e a tabela

1. Abrir https://console.neon.tech e entrar com o Google
   `bonellando@gmail.com` (conta já existe — tem o projeto `neis-pimentas`).
2. **New Project**: nome `centralboni`, região **AWS sa-east-1 (São Paulo)**,
   Postgres 18, plano **Free**. Criar.
3. No projeto novo, abrir o **SQL Editor** e rodar o conteúdo de
   `worker/sql/01-vaults.sql` (cria `public.vaults (vault_id text primary
   key, blob jsonb, updated_at bigint)`).
4. Copiar a **pooled connection string**: no dashboard do projeto,
   **Connect** → escolher a conexão com pooling (host termina em
   `-pooler.c-2.sa-east-1.aws.neon.tech`) → copiar a string completa
   (`postgresql://...?sslmode=require`). Guardar para o passo 2. **Nunca
   colar essa string em chat, arquivo do repo ou no bundle do site.**

### 2. Cloudflare Worker — segredo + deploy

1. No terminal, em `~/workspace/centralboni/worker`:
   `npm install` (instala `@neondatabase/serverless`, `wrangler`,
   `typescript`).
2. `npx wrangler login` — abrir a URL de OAuth no navegador e autorizar
   com a conta Cloudflare do Vítor.
3. `npx wrangler secret put DATABASE_URL` — colar a pooled connection
   string do passo 1.4.
4. `npx wrangler deploy` — anotar a URL do Worker, ex.:
   `https://centralboni-vault.<subdominio>.workers.dev`.
5. Testar o Worker (tabela ainda vazia — o esperado é 404):
   `curl "https://centralboni-vault.<subdominio>.workers.dev/vault?vault_id=0000000000000000000000000000000000000000000000000000000000000000"`
   → `{"error":"not_found"}`. Qualquer outra resposta (500, timeout)
   significa que o Worker ou o segredo está errado — corrigir antes de
   seguir.

### 3. Site — build com a URL do Worker + publicar

1. Na branch `main` (fazer merge da `migracao-neon` antes):
   `git checkout main && git merge migracao-neon`.
2. Build com a URL real do Worker:
   `VITE_VAULT_API_URL=https://centralboni-vault.<subdominio>.workers.dev npm run build`
3. Copiar o build para o `docs/` (é o que o GitHub Pages serve):
   ```sh
   cp dist/client/_shell.html docs/index.html
   rm -rf docs/assets && cp -r dist/client/assets docs/assets
   ```
   (Manter `docs/.nojekyll`, `favicon.ico`, `robots.txt` como estão.)
4. `git add docs && git commit -m "Central Boni: cofre no Neon (Worker)" && git push origin main`
5. Conferir o bundle ao vivo: baixar o JS do site e confirmar que ele
   contém a URL do Worker e NÃO contém `rtuaaopxkuwdxonxmwpt` (o host
   antigo da Lovable).

### 4. Seed orgânico — subir o cofre para o Neon (Chrome do Vítor)

1. **NÃO limpar os dados do Chrome dele antes deste passo.**
2. Abrir `https://bonicripto.github.io/centralboni` no Chrome dele (onde o
   cofre já abre com a cópia local) e desbloquear com a senha mestra.
3. Confirmar o status **"Sincronizado com a nuvem"** e clicar em
   **"Salvar na nuvem"** → tem que aparecer **"Salvo na nuvem."**
4. Conferir no SQL Editor do Neon:
   `SELECT vault_id, updated_at FROM vaults;` → **tem que ter 1 linha**.
   `SELECT pg_column_size(blob) FROM vaults;` → blob com ~27 KB.
   Se não houver linha: verificar a URL do Worker no bundle ao vivo
   (passo 3.5) e repetir o passo 4.3. **Não criar cofre novo em hipótese
   nenhuma.**

### 5. Teste no celular (critério de aceite)

1. Abrir `https://bonicripto.github.io/centralboni` no celular (sem cópia
   local) e desbloquear **com a mesma senha mestra**.
2. Conferir: **Todas 65**; cartões **VERIFICADAS 36** e **VENDIDAS 24**;
   abas Vendidas 22, Minhas 5, Criadas 28, Verificadas 4, Danificados 6.
3. Só depois do passo 5 passar, o cofre está migrado. Manter o backup
   `~/workspace/user/files/minhas-contas-backup__3.json` guardado.

## Rollback

Se algo falhar antes do passo 4: nada foi perdido — o cofre continua no
localStorage do Chrome dele e no backup. O site pode ser reconstruído a
partir de `main` sem a env (modo só-local) ou com a env antiga da Lovable
(a nuvem antiga está fora do ar, então não adianta). Depois do passo 4
passar, o Neon é a verdade compartilhada; a Lovable não é mais necessária.

## Arquivos (branch `migracao-neon`)

- `src/vaultApi.ts` — novo transporte do cofre (GET/POST no Worker).
- `src/App.tsx` — só remove o transporte Supabase e importa de `vaultApi`;
  resto idêntico.
- `src/test/vault-api.test.ts` — 11 testes do cliente (vitest).
- `worker/src/index.ts` — Worker (GET/POST /vault, CORS, validação).
- `worker/src/index.test.ts` — 14 testes do Worker (node --test, sem banco).
- `worker/wrangler.toml`, `worker/package.json`, `worker/tsconfig.json`,
  `worker/README.md`, `worker/sql/01-vaults.sql`.
- `.env.example` — `VITE_VAULT_API_URL` no lugar das vars do Supabase.

Testes: app `npm test` 51/51; worker `npm test` 14/14; `tsc --noEmit`
limpo nos arquivos novos/alterados (o `tsc` geral ainda mostra 4 erros
pré-existentes em `src/test/account-tabs.test.ts`, fora deste trabalho).
Build `npm run build` OK com `VITE_VAULT_API_URL` — o bundle gerado contém
a URL do Worker e nenhuma referência ao host antigo.
