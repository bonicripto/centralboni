// Testes do Worker centralboni-vault — sem banco e sem rede: o acesso ao
// Neon é injetado como uma função falsa (Sql). Rodar com:
//   cd worker && npm test        (node --test)
import test from "node:test";
import assert from "node:assert/strict";

import { createHandler, type Sql } from "./index.ts";

const VAULT_ID = "a".repeat(64);
const BLOB = { salt: "c2FsdA==", iv: "aXY=", ct: "Y3Q=" };
const ORIGIN = "https://bonicripto.github.io";

type Call = { text: string; params: unknown[] };

function makeFake(rows: Record<string, unknown>[], fail = false): { sql: Sql; calls: Call[] } {
  const calls: Call[] = [];
  const sql: Sql = async (text, params) => {
    calls.push({ text, params });
    if (fail) throw new Error("db down");
    return rows;
  };
  return { sql, calls };
}

function get(path: string, origin: string | null = ORIGIN): Request {
  const headers: Record<string, string> = {};
  if (origin) headers.Origin = origin;
  return new Request(`https://vault.example${path}`, { headers });
}

function post(body: unknown, rawBody?: string): Request {
  return new Request("https://vault.example/vault", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: ORIGIN },
    body: rawBody ?? JSON.stringify(body),
  });
}

test("GET /vault existente: 200 com blob e updated_at", async () => {
  const { sql, calls } = makeFake([{ blob: BLOB, updated_at: 123 }]);
  const res = await createHandler(sql)(get(`/vault?vault_id=${VAULT_ID}`));
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { blob: BLOB, updated_at: 123 });
  assert.equal(calls.length, 1);
  assert.match(calls[0].text, /FROM vaults WHERE vault_id = \$1/);
  assert.deepEqual(calls[0].params, [VAULT_ID]);
});

test("GET /vault: updated_at vindo como string (bigint) vira número", async () => {
  const { sql } = makeFake([{ blob: BLOB, updated_at: "1796316474143" }]);
  const res = await createHandler(sql)(get(`/vault?vault_id=${VAULT_ID}`));
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { blob: BLOB, updated_at: 1796316474143 });
});

test("GET /vault inexistente: 404 not_found", async () => {
  const { sql, calls } = makeFake([]);
  const res = await createHandler(sql)(get(`/vault?vault_id=${VAULT_ID}`));
  assert.equal(res.status, 404);
  assert.deepEqual(await res.json(), { error: "not_found" });
  assert.equal(calls.length, 1);
});

test("GET /vault com vault_id inválido: 400 sem tocar no banco", async () => {
  const { sql, calls } = makeFake([]);
  const res = await createHandler(sql)(get("/vault?vault_id=curto"));
  assert.equal(res.status, 400);
  assert.deepEqual(await res.json(), { error: "invalid_vault_id" });
  assert.equal(calls.length, 0);
});

test("GET /vault com blob corrompido no banco: 404 (não inventa cofre)", async () => {
  const { sql } = makeFake([{ blob: { salt: "x" }, updated_at: 1 }]);
  const res = await createHandler(sql)(get(`/vault?vault_id=${VAULT_ID}`));
  assert.equal(res.status, 404);
});

test("GET /vault com banco fora: 500 sem vazar detalhe", async () => {
  const { sql } = makeFake([], true);
  const res = await createHandler(sql)(get(`/vault?vault_id=${VAULT_ID}`));
  assert.equal(res.status, 500);
  assert.deepEqual(await res.json(), { error: "internal" });
});

test("POST /vault válido: 200 ok e upsert com blob como JSON", async () => {
  const { sql, calls } = makeFake([]);
  const res = await createHandler(sql)(
    post({ vault_id: VAULT_ID, blob: BLOB, updated_at: 456 }),
  );
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true });
  assert.equal(calls.length, 1);
  assert.match(calls[0].text, /ON CONFLICT \(vault_id\) DO UPDATE/);
  assert.deepEqual(calls[0].params, [VAULT_ID, JSON.stringify(BLOB), 456]);
});

test("POST /vault com vault_id inválido: 400 sem tocar no banco", async () => {
  const { sql, calls } = makeFake([]);
  const res = await createHandler(sql)(
    post({ vault_id: "x", blob: BLOB, updated_at: 1 }),
  );
  assert.equal(res.status, 400);
  assert.equal(calls.length, 0);
});

test("POST /vault com blob inválido: 400 sem tocar no banco", async () => {
  const { sql, calls } = makeFake([]);
  const res = await createHandler(sql)(
    post({ vault_id: VAULT_ID, blob: { salt: "x" }, updated_at: 1 }),
  );
  assert.equal(res.status, 400);
  assert.equal(calls.length, 0);
});

test("POST /vault com updated_at inválido: 400 sem tocar no banco", async () => {
  const { sql, calls } = makeFake([]);
  const res = await createHandler(sql)(
    post({ vault_id: VAULT_ID, blob: BLOB, updated_at: "ontem" }),
  );
  assert.equal(res.status, 400);
  assert.equal(calls.length, 0);
});

test("POST /vault com JSON malformado: 400", async () => {
  const { sql, calls } = makeFake([]);
  const res = await createHandler(sql)(post(null, "{não json"));
  assert.equal(res.status, 400);
  assert.equal(calls.length, 0);
});

test("OPTIONS: 204 com CORS", async () => {
  const { sql } = makeFake([]);
  const req = new Request("https://vault.example/vault", {
    method: "OPTIONS",
    headers: { Origin: ORIGIN, "Access-Control-Request-Method": "POST" },
  });
  const res = await createHandler(sql)(req);
  assert.equal(res.status, 204);
  assert.equal(res.headers.get("Access-Control-Allow-Origin"), ORIGIN);
});

test("origem fora da lista: CORS responde a origem do site (não a pedida)", async () => {
  const { sql } = makeFake([{ blob: BLOB, updated_at: 1 }]);
  const res = await createHandler(sql)(get(`/vault?vault_id=${VAULT_ID}`, "https://evil.example"));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("Access-Control-Allow-Origin"), ORIGIN);
});

test("rota desconhecida: 404", async () => {
  const { sql } = makeFake([]);
  const res = await createHandler(sql)(get("/outra"));
  assert.equal(res.status, 404);
});
