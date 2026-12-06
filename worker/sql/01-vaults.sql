-- Centralboni — tabela do cofre no Neon
-- Rodar no SQL Editor do projeto Neon "centralboni" (ver README.md).
-- Mesmo formato da tabela antiga do Supabase (vaults), sem RLS: o acesso
-- passa SÓ pelo Cloudflare Worker, que usa a connection string com
-- pooling. O banco não é exposto publicamente.
-- O blob é opaco ({salt, iv, ct}) — sem a senha mestra ninguém lê as contas.
-- NÃO há seed do blob aqui: o vault_id é derivado da senha mestra (PBKDF2)
-- e só o navegador do Vítor conhece a senha. O cofre sobe para o Neon no
-- primeiro desbloqueio no Chrome dele depois do deploy (o app já empurra
-- o cofre local para a nuvem sozinho ao abrir). Ver README.md.

create table if not exists public.vaults (
  vault_id text primary key,
  blob jsonb not null,
  updated_at bigint not null
);
