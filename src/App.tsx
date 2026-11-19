import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";

type Cycle = "monthly" | "yearly";

interface Account {
  id: string;
  service: string;
  login: string;
  password: string;
  url: string;
  purpose: string;
  category: string;
  notes: string;
  isSubscription: boolean;
  plan: string;
  price: string;
  cycle: Cycle;
  renewal: string;
  createdAt: number;
  sold?: boolean;
  soldTo?: string;
  verified?: boolean;
}

interface FormState {
  service: string;
  login: string;
  password: string;
  url: string;
  purpose: string;
  category: string;
  notes: string;
  isSubscription: boolean;
  plan: string;
  price: string;
  cycle: Cycle;
  renewal: string;
}

interface VaultFile {
  salt: string;
  iv: string;
  ct: string;
}

type Phase = "loading" | "setup" | "locked" | "open";

const VAULT_KEY = "minhas-contas-v1-vault";
const LEGACY_KEY = "minhas-contas-v1";
const VAULT_META_KEY = "minhas-contas-v1-meta";

// Nuvem (Supabase): o cofre criptografado é guardado aqui, identificado por um
// ID derivado da senha mestra. A chave pública (anon) vai embutida no JS do site
// por desenho — ela só permite ler e gravar cofres criptografados. O servidor
// nunca vê a senha mestra nem as contas.
const SUPABASE_URL = "https://rtuaaopxkuwdxonxmwpt.supabase.co";
const SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InJ0dWFhb3B4a3V3ZHhvbnhtd3B0Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTQ1MDk0NDEsImV4cCI6MjExMDA4NTQ0MX0.ISjnVXsAZzmch019pjPLEcUPcgRF9ff7JA3hiUmDB5M";
const VAULT_ID_SALT = "centralboni-vault-id-v1";

const SUGGESTED_CATEGORIES = ["Streaming", "E-mail", "Trabalho", "Finanças", "Assinatura", "Outros"];

const emptyForm: FormState = {
  service: "",
  login: "",
  password: "",
  url: "",
  purpose: "",
  category: "",
  notes: "",
  isSubscription: false,
  plan: "",
  price: "",
  cycle: "monthly",
  renewal: "",
};

function uid(): string {
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
}

function brl(value: number): string {
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(value);
}

function withProtocol(raw: string): string {
  const t = raw.trim();
  if (!t) return "";
  return /^https?:\/\//i.test(t) ? t : `https://${t}`;
}

function formatDate(iso: string): string {
  if (!iso) return "—";
  const parts = iso.split("-");
  if (parts.length !== 3) return iso;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

/* ---------- criptografia do cofre (só o cofre criptografado vai para a nuvem) ---------- */

function bufToB64(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = "";
  for (let i = 0; i < bytes.length; i += 8192) {
    s += String.fromCharCode(...bytes.subarray(i, i + 8192));
  }
  return btoa(s);
}

function b64ToBuf(b64: string): Uint8Array {
  const s = atob(b64);
  const bytes = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i);
  return bytes;
}

// O TypeScript mais novo exige BufferSource (ArrayBuffer de verdade) nas APIs
// de criptografia, e o Uint8Array genérico (ArrayBufferLike) não passa na
// verificação de tipos — o build de produção falha por isso. Copiar os bytes
// para um Uint8Array novo resolve sem mudar nenhum valor.
function toBytes(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  return new Uint8Array(bytes);
}

async function deriveKey(password: string, salt: Uint8Array): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey(
    "raw",
    toBytes(new TextEncoder().encode(password)),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: toBytes(salt), iterations: 150000, hash: "SHA-256" },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

async function encryptAccounts(key: CryptoKey, accounts: Account[], salt: Uint8Array): Promise<VaultFile> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = new TextEncoder().encode(JSON.stringify(accounts));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv: toBytes(iv) }, key, toBytes(data));
  return { salt: bufToB64(salt), iv: bufToB64(iv), ct: bufToB64(ct) };
}

async function decryptAccounts(key: CryptoKey, vault: VaultFile): Promise<Account[]> {
  const pt = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: toBytes(b64ToBuf(vault.iv)) },
    key,
    toBytes(b64ToBuf(vault.ct)),
  );
  const parsed: unknown = JSON.parse(new TextDecoder().decode(pt));
  return Array.isArray(parsed) ? (parsed as Account[]) : [];
}

function bufToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

// ID do cofre na nuvem, derivado só da senha mestra: a mesma senha sempre gera o
// mesmo ID, em qualquer navegador. Não serve para descriptografar nada.
async function vaultIdFor(password: string): Promise<string> {
  const base = await crypto.subtle.importKey(
    "raw",
    toBytes(new TextEncoder().encode(password)),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: toBytes(new TextEncoder().encode(VAULT_ID_SALT)), iterations: 100000, hash: "SHA-256" },
    base,
    256,
  );
  return bufToHex(new Uint8Array(bits));
}

interface RemoteVault {
  blob: VaultFile;
  updated_at: number;
}

async function fetchRemoteVault(vaultId: string): Promise<RemoteVault | null> {
  const res = await fetch(
    `${SUPABASE_URL}/rest/v1/vaults?vault_id=eq.${encodeURIComponent(vaultId)}&select=blob,updated_at`,
    {
      headers: {
        apikey: SUPABASE_ANON_KEY,
        Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
      },
    },
  );
  if (!res.ok) return null;
  const rows = (await res.json()) as RemoteVault[];
  return Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
}

async function pushRemoteVault(vaultId: string, vault: VaultFile, updatedAt: number): Promise<boolean> {
  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/vaults`, {
      method: "POST",
      headers: {
        apikey: SUPABASE_ANON_KEY,
        Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
        "Content-Type": "application/json",
        Prefer: "resolution=merge-duplicates,return=minimal",
      },
      body: JSON.stringify({ vault_id: vaultId, blob: vault, updated_at: updatedAt }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

function writeMeta(updatedAt: number) {
  try {
    localStorage.setItem(VAULT_META_KEY, JSON.stringify({ updatedAt }));
  } catch {
    // armazenamento indisponível; segue sem registrar
  }
}

function readVault(): VaultFile | null {
  try {
    const raw = localStorage.getItem(VAULT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as VaultFile;
    if (!parsed.salt || !parsed.iv || !parsed.ct) return null;
    return parsed;
  } catch {
    return null;
  }
}

function loadLegacyAccounts(): Account[] {
  try {
    const raw = localStorage.getItem(LEGACY_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as Account[]) : [];
  } catch {
    return [];
  }
}

export default function App() {
  const [phase, setPhase] = useState<Phase>("loading");
  const keyRef = useRef<CryptoKey | null>(null);
  // Salt FIXO do cofre: o mesmo usado para derivar a chave. Ele nunca muda
  // depois da criação — trocar o salt a cada salvamento quebraria o desbloqueio.
  const saltRef = useRef<Uint8Array | null>(null);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [masterPass, setMasterPass] = useState("");
  const [masterConfirm, setMasterConfirm] = useState("");
  const [lockError, setLockError] = useState("");
  const [busy, setBusy] = useState(false);
  const [legacyCount, setLegacyCount] = useState(0);

  // Nuvem: qual cofre é este (ID derivado da senha) e o estado da sincronização.
  const vaultIdRef = useRef<string | null>(null);
  const importedRef = useRef(false);
  const [syncStatus, setSyncStatus] = useState<"idle" | "syncing" | "ok" | "offline">("idle");
  const [syncMsg, setSyncMsg] = useState("");
  const [existingPass, setExistingPass] = useState("");

  async function pushCurrentVault(vault: VaultFile, updatedAt: number) {
    const vaultId = vaultIdRef.current;
    if (!vaultId) return;
    setSyncStatus("syncing");
    const ok = await pushRemoteVault(vaultId, vault, updatedAt);
    setSyncStatus(ok ? "ok" : "offline");
  }

  // Botão "Salvar na nuvem": grava o cofre na nuvem na hora e mostra o resultado.
  async function handleSyncNow() {
    if (!keyRef.current || !saltRef.current || !vaultIdRef.current) return;
    setSyncStatus("syncing");
    setSyncMsg("");
    try {
      const vault = await encryptAccounts(keyRef.current, accounts, saltRef.current);
      try {
        localStorage.setItem(VAULT_KEY, JSON.stringify(vault));
      } catch {
        // segue: os dados em tela continuam
      }
      const now = Date.now();
      writeMeta(now);
      const ok = await pushRemoteVault(vaultIdRef.current, vault, now);
      setSyncStatus(ok ? "ok" : "offline");
      setSyncMsg(
        ok
          ? "Salvo na nuvem."
          : "Não consegui conectar com a nuvem. Confira a internet e tente de novo.",
      );
    } catch {
      setSyncStatus("offline");
      setSyncMsg("Não consegui salvar na nuvem. Tente de novo.");
    }
  }

  const [form, setForm] = useState<FormState>(emptyForm);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [visiblePasswords, setVisiblePasswords] = useState<Record<string, boolean>>({});
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [soldFormId, setSoldFormId] = useState<string | null>(null);
  const [soldToInput, setSoldToInput] = useState("");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [onlySubs, setOnlySubs] = useState(false);

  useEffect(() => {
    document.title = "Minhas Contas";
  }, []);

  // Decide a tela inicial: com cofre pede a senha; sem cofre pede para criar.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const vault = readVault();
    if (vault) {
      setPhase("locked");
    } else {
      setLegacyCount(loadLegacyAccounts().length);
      setPhase("setup");
    }
  }, []);

  // Salva criptografado sempre que as contas mudam com o cofre aberto.
  // Usa SEMPRE o salt fixo do cofre (saltRef): se o salt mudasse a cada
  // salvamento, a chave derivada no próximo desbloqueio seria outra e o
  // cofre nunca mais abriria.
  useEffect(() => {
    if (phase !== "open" || !keyRef.current || !saltRef.current) return;
    const key = keyRef.current;
    const salt = saltRef.current;
    const list = accounts;
    encryptAccounts(key, list, salt)
      .then((vault) => {
        try {
          localStorage.setItem(VAULT_KEY, JSON.stringify(vault));
        } catch {
          // armazenamento indisponível; segue sem salvar
        }
        const now = Date.now();
        writeMeta(now);
        void pushCurrentVault(vault, now);
      })
      .catch(() => {
        // falha ao criptografar; os dados em tela continuam, sem salvar
      });
  }, [accounts, phase]);

  // Bloqueia sozinho após 5 minutos sem uso (clique, tecla ou toque).
  useEffect(() => {
    if (phase !== "open") return;
    let timer = window.setTimeout(() => lock(), 5 * 60 * 1000);
    const reset = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => lock(), 5 * 60 * 1000);
    };
    const events = ["mousedown", "keydown", "touchstart"];
    events.forEach((ev) => window.addEventListener(ev, reset));
    return () => {
      window.clearTimeout(timer);
      events.forEach((ev) => window.removeEventListener(ev, reset));
    };
  }, [phase]);

  // Link direto de cadastro (?novo=1): abre o formulário assim que o cofre abre.
  // É o link para a tracker chegar e cadastrar sem procurar o botão.
  useEffect(() => {
    if (phase !== "open") return;
    try {
      if (new URLSearchParams(window.location.search).get("novo") === "1") {
        startNew();
      }
    } catch {
      // sem acesso à URL; segue sem abrir o formulário
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase]);

  async function handleSetup(e: FormEvent) {
    e.preventDefault();
    setLockError("");
    if (masterPass.length < 8) {
      setLockError("A senha mestra precisa ter pelo menos 8 caracteres.");
      return;
    }
    if (masterPass !== masterConfirm) {
      setLockError("As senhas não coincidem. Digite a mesma senha nos dois campos.");
      return;
    }
    if (!window.crypto || !window.crypto.subtle) {
      setLockError("Este navegador não suporta criptografia. Abra o site em outro navegador.");
      return;
    }
    setBusy(true);
    try {
      const migrated = loadLegacyAccounts();
      const salt = crypto.getRandomValues(new Uint8Array(16));
      const key = await deriveKey(masterPass, salt);
      const vault = await encryptAccounts(key, migrated, salt);
      localStorage.setItem(VAULT_KEY, JSON.stringify(vault));
      try {
        localStorage.removeItem(LEGACY_KEY);
      } catch {
        // segue: o cofre já está salvo
      }
      keyRef.current = key;
      saltRef.current = salt;
      vaultIdRef.current = await vaultIdFor(masterPass);
      importedRef.current = false;
      const now = Date.now();
      writeMeta(now);
      await pushCurrentVault(vault, now);
      setAccounts(migrated);
      setMasterPass("");
      setMasterConfirm("");
      setPhase("open");
    } catch {
      setLockError("Não foi possível criar o cofre. Tente novamente.");
    } finally {
      setBusy(false);
    }
  }

  async function handleUnlock(e: FormEvent, passwordOverride?: string) {
    e.preventDefault();
    setLockError("");
    const password = passwordOverride ?? masterPass;
    if (!window.crypto || !window.crypto.subtle) {
      setLockError("Este navegador não suporta criptografia. Abra o site em outro navegador.");
      return;
    }
    setBusy(true);
    try {
      const vaultId = await vaultIdFor(password);
      let remote: RemoteVault | null = null;
      try {
        remote = await fetchRemoteVault(vaultId);
      } catch {
        remote = null;
      }
      const localVault = readVault();
      // A nuvem é a verdade compartilhada: se existe um cofre na nuvem, ele vence.
      // Só usa o cofre deste navegador quando não há nuvem (offline) ou quando
      // acabou de importar um backup (ação explícita de substituir o cofre).
      const candidates: VaultFile[] = [];
      if (importedRef.current && localVault) {
        candidates.push(localVault);
        if (remote) candidates.push(remote.blob);
      } else if (remote) {
        candidates.push(remote.blob);
        if (localVault) candidates.push(localVault);
      } else if (localVault) {
        candidates.push(localVault);
      }
      if (candidates.length === 0) {
        setLockError("Nenhum cofre com essa senha. Confira a senha ou crie um cofre novo.");
        return;
      }
      let opened: { key: CryptoKey; salt: Uint8Array; list: Account[] } | null = null;
      let openedFromRemote = false;
      for (const candidate of candidates) {
        try {
          const key = await deriveKey(password, b64ToBuf(candidate.salt));
          const list = await decryptAccounts(key, candidate);
          opened = { key, salt: b64ToBuf(candidate.salt), list };
          openedFromRemote = remote !== null && candidate === remote.blob;
          const now = Date.now();
          try {
            localStorage.setItem(VAULT_KEY, JSON.stringify(candidate));
          } catch {
            // segue: os dados em tela continuam
          }
          writeMeta(now);
          vaultIdRef.current = vaultId;
          importedRef.current = false;
          if (openedFromRemote) {
            setSyncStatus("ok");
          } else {
            void pushCurrentVault(candidate, now);
          }
          break;
        } catch {
          // senha não abre este candidato; tenta o próximo
        }
      }
      if (!opened) {
        setLockError("Senha mestra incorreta. Tente novamente.");
        return;
      }
      keyRef.current = opened.key;
      saltRef.current = opened.salt;
      setAccounts(opened.list);
      setMasterPass("");
      setExistingPass("");
      setPhase("open");
    } catch {
      setLockError("Não foi possível abrir o cofre. Tente novamente.");
    } finally {
      setBusy(false);
    }
  }

  function lock() {
    keyRef.current = null;
    saltRef.current = null;
    vaultIdRef.current = null;
    setAccounts([]);
    setForm(emptyForm);
    setShowForm(false);
    setEditingId(null);
    setVisiblePasswords({});
    setConfirmDeleteId(null);
    setSoldFormId(null);
    setSoldToInput("");
    setMasterPass("");
    setExistingPass("");
    setLockError("");
    setSyncStatus("idle");
    setPhase("locked");
  }

  /* ---------- troca da senha mestra ---------- */

  const [newMasterPass, setNewMasterPass] = useState("");
  const [newMasterConfirm, setNewMasterConfirm] = useState("");
  const [changePassError, setChangePassError] = useState("");
  const [changePassMsg, setChangePassMsg] = useState("");
  const [changingPass, setChangingPass] = useState(false);

  async function handleChangePassword(e: FormEvent) {
    e.preventDefault();
    setChangePassError("");
    setChangePassMsg("");
    if (newMasterPass.length < 8) {
      setChangePassError("A senha mestra precisa ter pelo menos 8 caracteres.");
      return;
    }
    if (newMasterPass !== newMasterConfirm) {
      setChangePassError("As senhas não coincidem. Digite a mesma senha nos dois campos.");
      return;
    }
    if (!keyRef.current) {
      setChangePassError("O cofre não está aberto. Abra o cofre e tente de novo.");
      return;
    }
    setChangingPass(true);
    try {
      const newSalt = crypto.getRandomValues(new Uint8Array(16));
      const newKey = await deriveKey(newMasterPass, newSalt);
      const vault = await encryptAccounts(newKey, accounts, newSalt);
      localStorage.setItem(VAULT_KEY, JSON.stringify(vault));
      keyRef.current = newKey;
      saltRef.current = newSalt;
      vaultIdRef.current = await vaultIdFor(newMasterPass);
      importedRef.current = false;
      const now = Date.now();
      writeMeta(now);
      await pushCurrentVault(vault, now);
      setNewMasterPass("");
      setNewMasterConfirm("");
      setChangePassMsg("Senha mestra alterada. A partir de agora use a senha nova para abrir o cofre.");
    } catch {
      setChangePassError("Não consegui trocar a senha. Tente de novo.");
    } finally {
      setChangingPass(false);
    }
  }

  /* ---------- backup do cofre (o arquivo é o cofre criptografado) ---------- */

  const [importCandidate, setImportCandidate] = useState<VaultFile | null>(null);
  const [importError, setImportError] = useState("");
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  function exportBackup() {
    try {
      const raw = localStorage.getItem(VAULT_KEY);
      if (!raw) return;
      const blob = new Blob([raw], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "minhas-contas-backup.json";
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch {
      // sem acesso ao download; segue sem exportar
    }
  }

  function parseVaultFile(text: string): VaultFile | null {
    try {
      const parsed = JSON.parse(text) as VaultFile;
      if (
        typeof parsed.salt === "string" &&
        typeof parsed.iv === "string" &&
        typeof parsed.ct === "string"
      ) {
        return parsed;
      }
      return null;
    } catch {
      return null;
    }
  }

  function handleImportFile(file: File | undefined) {
    setImportError("");
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const vault = parseVaultFile(String(reader.result || ""));
      if (!vault) {
        setImportError("Esse arquivo não é um backup válido do Minhas Contas.");
        return;
      }
      setImportCandidate(vault);
    };
    reader.onerror = () => {
      setImportError("Não foi possível ler esse arquivo.");
    };
    reader.readAsText(file);
  }

  function confirmImport() {
    if (!importCandidate) return;
    try {
      localStorage.setItem(VAULT_KEY, JSON.stringify(importCandidate));
    } catch {
      setImportError("Não foi possível salvar o backup neste navegador.");
      return;
    }
    try {
      localStorage.removeItem(LEGACY_KEY);
    } catch {
      // segue: o cofre importado já está salvo
    }
    setImportCandidate(null);
    setImportError("");
    importedRef.current = true;
    writeMeta(Date.now());
    lock();
  }

  function cancelImport() {
    setImportCandidate(null);
    setImportError("");
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  const categories = useMemo(() => {
    const set = new Set<string>();
    accounts.forEach((a) => {
      if (a.category.trim()) set.add(a.category.trim());
    });
    return Array.from(set).sort();
  }, [accounts]);

  const monthlyTotal = useMemo(() => {
    return accounts.reduce((sum, a) => {
      if (!a.isSubscription) return sum;
      const price = parseFloat(a.price.replace(",", ".")) || 0;
      return sum + (a.cycle === "yearly" ? price / 12 : price);
    }, 0);
  }, [accounts]);

  const subCount = useMemo(() => accounts.filter((a) => a.isSubscription).length, [accounts]);

  const soldCount = useMemo(() => accounts.filter((a) => a.sold).length, [accounts]);

  const verifiedCount = useMemo(() => accounts.filter((a) => a.verified).length, [accounts]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return accounts.filter((a) => {
      if (onlySubs && !a.isSubscription) return false;
      if (categoryFilter !== "all" && a.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        a.service.toLowerCase().includes(q) ||
        a.login.toLowerCase().includes(q) ||
        a.purpose.toLowerCase().includes(q) ||
        (a.soldTo || "").toLowerCase().includes(q)
      );
    });
  }, [accounts, search, categoryFilter, onlySubs]);

  function set(field: keyof FormState, value: string | boolean) {
    setForm((f) => ({ ...f, [field]: value }));
  }

  function fallbackCopy(text: string, done: () => void) {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand("copy");
    } catch {
      // sem acesso à área de transferência
    }
    document.body.removeChild(ta);
    done();
  }

  function copyText(key: string, text: string) {
    const done = () => {
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((c) => (c === key ? null : c)), 1500);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(() => fallbackCopy(text, done));
    } else {
      fallbackCopy(text, done);
    }
  }

  function startNew() {
    setForm(emptyForm);
    setEditingId(null);
    setShowPassword(false);
    setShowForm(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function startEdit(a: Account) {
    setForm({
      service: a.service,
      login: a.login,
      password: a.password,
      url: a.url,
      purpose: a.purpose,
      category: a.category,
      notes: a.notes,
      isSubscription: a.isSubscription,
      plan: a.plan,
      price: a.price,
      cycle: a.cycle,
      renewal: a.renewal,
    });
    setEditingId(a.id);
    setShowPassword(false);
    setShowForm(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function cancelForm() {
    setForm(emptyForm);
    setEditingId(null);
    setShowPassword(false);
    setShowForm(false);
  }

  function submitForm(e: FormEvent) {
    e.preventDefault();
    // Título é opcional — só login e senha são obrigatórios.
    if (!form.login.trim() || !form.password) return;
    if (editingId) {
      setAccounts((list) => list.map((a) => (a.id === editingId ? { ...a, ...form } : a)));
    } else {
      const account: Account = { ...form, id: uid(), createdAt: Date.now() };
      setAccounts((list) => [account, ...list]);
    }
    cancelForm();
  }


  function removeAccount(id: string) {
    setAccounts((list) => list.filter((a) => a.id !== id));
    setConfirmDeleteId(null);
  }

  function openSoldForm(a: Account) {
    setSoldFormId(a.id);
    setSoldToInput(a.soldTo || "");
  }

  function saveSold(a: Account) {
    setAccounts((list) =>
      list.map((x) => (x.id === a.id ? { ...x, sold: true, soldTo: soldToInput.trim() } : x)),
    );
    setSoldFormId(null);
    setSoldToInput("");
  }

  function clearSold(a: Account) {
    setAccounts((list) =>
      list.map((x) => (x.id === a.id ? { ...x, sold: false, soldTo: "" } : x)),
    );
  }

  // Marcar como verificado é só um selo, sem pedir nada: salva pelo mesmo
  // auto-save das outras mudanças (o efeito que observa `accounts`).
  function setVerified(a: Account, value: boolean) {
    setAccounts((list) =>
      list.map((x) => (x.id === a.id ? { ...x, verified: value } : x)),
    );
  }

  function toggleVisible(id: string) {
    setVisiblePasswords((v) => ({ ...v, [id]: !v[id] }));
  }

  const inputCls =
    "w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 outline-none placeholder:text-zinc-500 focus:border-amber-400 focus:ring-1 focus:ring-amber-400";
  const labelCls = "mb-1 block text-xs font-semibold uppercase tracking-wide text-zinc-400";