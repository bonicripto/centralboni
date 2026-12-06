// Centralboni — API do cofre no Neon (Cloudflare Worker).
//
// O app é um site estático no GitHub Pages e não pode guardar a connection
// string do Postgres: este Worker é a única peça com acesso ao banco. Ele
// expõe só o necessário — buscar e gravar o blob criptografado {salt, iv,
// ct} por vault_id — e nada mais.
//
// Segurança — igual ao desenho anterior (Supabase anon key): o endpoint é
// público por desenho. A proteção real é (1) o vault_id, saída de 256 bits
// do PBKDF2 da senha mestra, impossível de adivinhar, e (2) a criptografia
// AES-GCM do blob, que só abre com a senha mestra no navegador. O Worker
// NUNCA recebe a senha mestra, nunca descriptografa nada e nunca registra
// o conteúdo do blob. A connection string do Neon vive como segredo do
// Worker (DATABASE_URL) — nunca no repo, nunca no bundle do site.
//
// Rotas:
//   GET  /vault?vault_id=<hex 64>  -> 200 {blob, updated_at} | 404
//   POST /vault {vault_id, blob, updated_at} -> 200 {ok: true}
// Upsert com última escrita vencendo, igual ao PostgREST anterior.

import { neon } from "@neondatabase/serverless";

// Função de consulta mínima: texto SQL + parâmetros -> linhas. O driver
// Neon é adaptado para ela em makeSql; os testes injetam um falso.
export type Sql = (text: string, params: unknown[]) => Promise<Record<string, unknown>[]>;

export interface Env {
  DATABASE_URL: string;
}

// Origens que podem chamar a API a partir do navegador. O site no ar é o
// GitHub Pages; localhost só para desenvolvimento local.
const ALLOWED_ORIGINS = [
  "https://bonicripto.github.io",
  "http://localhost:5173",
  "http://localhost:4173",
];

const VAULT_ID_RE = /^[0-9a-f]{64}$/;

function corsHeaders(origin: string | null): Record<string, string> {
  const allow = origin && ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0];
  return {
    "Access-Control-Allow-Origin": allow,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
  };
}

function json(body: unknown, status: number, origin: string | null): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...corsHeaders(origin) },
  });
}

function isVaultBlob(value: unknown): value is { salt: string; iv: string; ct: string } {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.salt === "string" &&
    v.salt.length > 0 &&
    typeof v.iv === "string" &&
    v.iv.length > 0 &&
    typeof v.ct === "string" &&
    v.ct.length > 0
  );
}

async function handleGet(sql: Sql, vaultId: string, origin: string | null): Promise<Response> {
  if (!VAULT_ID_RE.test(vaultId)) {
    return json({ error: "invalid_vault_id" }, 400, origin);
  }
  const rows = await sql("SELECT blob, updated_at FROM vaults WHERE vault_id = $1", [vaultId]);
  if (rows.length === 0) {
    return json({ error: "not_found" }, 404, origin);
  }
  const row = rows[0];
  // O driver pode devolver bigint como string: normalizar para número.
  const updatedAt = Number(row.updated_at);
  if (!isVaultBlob(row.blob) || !Number.isFinite(updatedAt)) {
    // Linha corrompida: não inventar um cofre — o app segue com o local.
    return json({ error: "not_found" }, 404, origin);
  }
  return json({ blob: row.blob, updated_at: updatedAt }, 200, origin);
}

async function handlePost(sql: Sql, body: unknown, origin: string | null): Promise<Response> {
  if (!body || typeof body !== "object") {
    return json({ error: "invalid_body" }, 400, origin);
  }
  const b = body as Record<string, unknown>;
  if (typeof b.vault_id !== "string" || !VAULT_ID_RE.test(b.vault_id)) {
    return json({ error: "invalid_vault_id" }, 400, origin);
  }
  if (!isVaultBlob(b.blob)) {
    return json({ error: "invalid_blob" }, 400, origin);
  }
  if (typeof b.updated_at !== "number" || !Number.isFinite(b.updated_at)) {
    return json({ error: "invalid_updated_at" }, 400, origin);
  }
  await sql(
    `INSERT INTO vaults (vault_id, blob, updated_at) VALUES ($1, $2::jsonb, $3)
     ON CONFLICT (vault_id) DO UPDATE SET blob = EXCLUDED.blob, updated_at = EXCLUDED.updated_at`,
    [b.vault_id, JSON.stringify(b.blob), b.updated_at],
  );
  return json({ ok: true }, 200, origin);
}

export function createHandler(sql: Sql): (request: Request) => Promise<Response> {
  return async (request: Request): Promise<Response> => {
    const origin = request.headers.get("Origin");
    const url = new URL(request.url);
    try {
      if (request.method === "OPTIONS") {
        return new Response(null, { status: 204, headers: corsHeaders(origin) });
      }
      if (url.pathname === "/vault" && request.method === "GET") {
        return await handleGet(sql, url.searchParams.get("vault_id") ?? "", origin);
      }
      if (url.pathname === "/vault" && request.method === "POST") {
        let body: unknown;
        try {
          body = await request.json();
        } catch {
          return json({ error: "invalid_body" }, 400, origin);
        }
        return await handlePost(sql, body, origin);
      }
      return json({ error: "not_found" }, 404, origin);
    } catch {
      // Não vazar detalhe de banco para o cliente.
      return json({ error: "internal" }, 500, origin);
    }
  };
}

function makeSql(env: Env): Sql {
  const query = neon(env.DATABASE_URL);
  // O driver aceita chamada comum (texto + parâmetros), além de template tag.
  return (text, params) =>
    query(text, params) as unknown as Promise<Record<string, unknown>[]>;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (!env.DATABASE_URL) {
      return json({ error: "misconfigured" }, 500, request.headers.get("Origin"));
    }
    return createHandler(makeSql(env))(request);
  },
};
