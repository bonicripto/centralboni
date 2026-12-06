import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fetchRemoteVault, pushRemoteVault } from "@/vaultApi";

const API = "https://centralboni-vault.exemplo.workers.dev";
const VAULT_ID = "a".repeat(64);
const BLOB = { salt: "c2FsdA==", iv: "aXY=", ct: "Y3Q=" };

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("vaultApi — busca do cofre (GET /vault)", () => {
  beforeEach(() => {
    vi.stubEnv("VITE_VAULT_API_URL", API);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("sem VITE_VAULT_API_URL, retorna null sem chamar a rede (modo offline)", async () => {
    vi.stubEnv("VITE_VAULT_API_URL", "");
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    await expect(fetchRemoteVault(VAULT_ID)).resolves.toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("200 com blob válido: devolve o cofre e chama a URL certa", async () => {
    const fetchSpy = vi.fn().mockResolvedValue(jsonResponse({ blob: BLOB, updated_at: 123 }));
    vi.stubGlobal("fetch", fetchSpy);
    await expect(fetchRemoteVault(VAULT_ID)).resolves.toEqual({ blob: BLOB, updated_at: 123 });
    expect(fetchSpy).toHaveBeenCalledWith(`${API}/vault?vault_id=${VAULT_ID}`);
  });

  it("404 (cofre não existe no banco novo): retorna null", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({ error: "not_found" }, 404)));
    await expect(fetchRemoteVault(VAULT_ID)).resolves.toBeNull();
  });

  it("500: retorna null (o app segue com o cofre local)", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({ error: "boom" }, 500)));
    await expect(fetchRemoteVault(VAULT_ID)).resolves.toBeNull();
  });

  it("resposta malformada (blob incompleto): retorna null", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(jsonResponse({ blob: { salt: "x" }, updated_at: 1 })),
    );
    await expect(fetchRemoteVault(VAULT_ID)).resolves.toBeNull();
  });

  it("resposta malformada (updated_at não é número): retorna null", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(jsonResponse({ blob: BLOB, updated_at: "123" })),
    );
    await expect(fetchRemoteVault(VAULT_ID)).resolves.toBeNull();
  });

  it("falha de rede: retorna null", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("down")));
    await expect(fetchRemoteVault(VAULT_ID)).resolves.toBeNull();
  });
});

describe("vaultApi — gravação do cofre (POST /vault)", () => {
  beforeEach(() => {
    vi.stubEnv("VITE_VAULT_API_URL", API);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("sem VITE_VAULT_API_URL, retorna false sem chamar a rede", async () => {
    vi.stubEnv("VITE_VAULT_API_URL", "");
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    await expect(pushRemoteVault(VAULT_ID, BLOB, 123)).resolves.toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("200: envia o blob como JSON e retorna true", async () => {
    const fetchSpy = vi.fn().mockResolvedValue(jsonResponse({ ok: true }));
    vi.stubGlobal("fetch", fetchSpy);
    await expect(pushRemoteVault(VAULT_ID, BLOB, 123)).resolves.toBe(true);
    expect(fetchSpy).toHaveBeenCalledWith(
      `${API}/vault`,
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ vault_id: VAULT_ID, blob: BLOB, updated_at: 123 }),
      }),
    );
  });

  it("não-200: retorna false", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({ error: "boom" }, 500)));
    await expect(pushRemoteVault(VAULT_ID, BLOB, 123)).resolves.toBe(false);
  });

  it("falha de rede: retorna false", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("down")));
    await expect(pushRemoteVault(VAULT_ID, BLOB, 123)).resolves.toBe(false);
  });
});
