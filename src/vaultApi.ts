// Centralboni — camada de armazenamento do cofre (migração Neon, 2026-12-06).
//
// O cofre criptografado {salt, iv, ct} vive no Neon (Postgres), atrás de uma
// API mínima (Cloudflare Worker, ver worker/). O navegador NUNCA vê a senha
// mestra nem as contas aqui: só busca/grava o blob opaco, identificado por um
// ID derivado da senha mestra (PBKDF2, ver App.tsx: vaultIdFor). A
// descriptografia continua só no navegador do usuário.
//
// Modelo de segurança — igual ao do Supabase anon key anterior: o endpoint é
// público por desenho. A proteção real é (1) o vault_id, saída de 256 bits
// do PBKDF2, impossível de adivinhar, e (2) a criptografia AES-GCM do blob,
// que só abre com a senha mestra. Nenhuma credencial de banco vai para o
// navegador nem para o git: a connection string do Neon vive como segredo
// do Worker (ver worker/README.md).
//
// Configuração por ambiente (ver .env.example):
//   VITE_VAULT_API_URL — URL base do Worker, ex.:
//   https://centralboni-vault.<subdominio>.workers.dev
// Sem ela, o app segue só com o cofre local (modo offline), como antes.

export interface VaultFile {
  salt: string;
  iv: string;
  ct: string;
}

export interface RemoteVault {
  blob: VaultFile;
  updated_at: number;
}

function vaultApiUrl(): string | undefined {
  const url = import.meta.env["VITE_VAULT_API_URL"] as string | undefined;
  return url && url.trim() ? url.replace(/\/$/, "") : undefined;
}

function isVaultFile(value: unknown): value is VaultFile {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v["salt"] === "string" &&
    (v["salt"] as string).length > 0 &&
    typeof v["iv"] === "string" &&
    (v["iv"] as string).length > 0 &&
    typeof v["ct"] === "string" &&
    (v["ct"] as string).length > 0
  );
}

function isRemoteVault(value: unknown): value is RemoteVault {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return isVaultFile(v["blob"]) && typeof v["updated_at"] === "number";
}

// Busca o cofre remoto pelo vault_id. Retorna null quando não há API
// configurada, quando o cofre não existe (404) ou quando a rede falha —
// em todos esses casos o app segue com o cofre local, como antes.
export async function fetchRemoteVault(vaultId: string): Promise<RemoteVault | null> {
  const base = vaultApiUrl();
  if (!base) return null;
  try {
    const res = await fetch(`${base}/vault?vault_id=${encodeURIComponent(vaultId)}`);
    if (!res.ok) return null;
    const data: unknown = await res.json();
    return isRemoteVault(data) ? data : null;
  } catch {
    return null;
  }
}

// Grava (upsert) o cofre remoto. Retorna true só quando o Worker confirma.
// Última escrita vence, igual ao upsert do PostgREST anterior.
export async function pushRemoteVault(
  vaultId: string,
  vault: VaultFile,
  updatedAt: number,
): Promise<boolean> {
  const base = vaultApiUrl();
  if (!base) return false;
  try {
    const res = await fetch(`${base}/vault`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ vault_id: vaultId, blob: vault, updated_at: updatedAt }),
    });
    return res.ok;
  } catch {
    return false;
  }
}
