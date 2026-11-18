import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";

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

/* ---------- Muse Tracker — relatórios das Muses (Supabase, aberto, sem login) ---------- */
// A anon key é pública por desenho: só permite ler e inserir relatórios.
// Nenhuma senha vai para o Supabase — senhas ficam só no cofre local.

const SUPABASE_URL = "https://rtuaaopxkuwdxonxmwpt.supabase.co";
const SUPABASE_ANON_KEY =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InJ0dWFhb3B4a3V3ZHhvbnhtd3B0Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTQ1MDk0NDEsImV4cCI6MjExMDA4NTQ0MX0.ISjnVXsAZzmch019pjPLEcUPcgRF9ff7JA3hiUmDB5M";
const REPORT_MAX_CHARS = 20000;

interface TrackerReport {
  id: string;
  created_at: string;
  muse_name: string;
  content: string;
}

async function fetchTrackerReports(): Promise<TrackerReport[]> {
  const res = await fetch(
    `${SUPABASE_URL}/rest/v1/reports?select=id,created_at,muse_name,content&order=created_at.desc&limit=100`,
    {
      headers: {
        apikey: SUPABASE_ANON_KEY,
        Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
      },
    },
  );
  if (!res.ok) throw new Error("Falha ao carregar relatórios.");
  return (await res.json()) as TrackerReport[];
}

async function postTrackerReport(museName: string, content: string): Promise<void> {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/reports`, {
    method: "POST",
    headers: {
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
      "Content-Type": "application/json",
      Prefer: "return=minimal",
    },
    body: JSON.stringify({ muse_name: museName, content }),
  });
  if (!res.ok) throw new Error("Falha ao enviar o relatório.");
}

function formatReportDate(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function ReportsView(props: {
  vaultOpen: boolean;
  onSaveAccount: (login: string, password: string, notes: string) => void;
  onGoToVault: () => void;
}) {
  const [reports, setReports] = useState<TrackerReport[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [museName, setMuseName] = useState("");
  const [content, setContent] = useState("");
  const [sending, setSending] = useState(false);
  const [registeringId, setRegisteringId] = useState<string | null>(null);
  const [regLogin, setRegLogin] = useState("");
  const [regPassword, setRegPassword] = useState("");

  const load = useCallback(async () => {
    try {
      const list = await fetchTrackerReports();
      setReports(list);
      setError("");
    } catch {
      setError("Não consegui carregar os relatórios.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    const id = window.setInterval(load, 30000);
    return () => window.clearInterval(id);
  }, [load]);

  async function sendReport(e: FormEvent) {
    e.preventDefault();
    if (!museName.trim() || !content.trim()) {
      setError("Preencha o nome da Muse e o relatório.");
      return;
    }
    setSending(true);
    setError("");
    try {
      await postTrackerReport(museName.trim(), content.trim());
      setContent("");
      setNotice("Relatório enviado!");
      window.setTimeout(() => setNotice(""), 4000);
      load();
    } catch {
      setError("Não consegui enviar o relatório. Tente novamente.");
    } finally {
      setSending(false);
    }
  }

  function saveFromReport(r: TrackerReport) {
    if (!regLogin.trim() || !regPassword) return;
    props.onSaveAccount(
      regLogin.trim(),
      regPassword,
      `Relatório de ${r.muse_name} em ${formatReportDate(r.created_at)}`,
    );
    setRegisteringId(null);
    setRegLogin("");
    setRegPassword("");
    setNotice("Conta salva no cofre!");
    window.setTimeout(() => setNotice(""), 4000);
  }

  const inputCls =
    "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-slate-900 focus:ring-1 focus:ring-slate-900";
  const isChefe = (name: string) => name.trim().toLowerCase() === "muse";

  return (
    <div className="min-h-screen bg-slate-100 text-slate-900">
      <header className="bg-slate-900 text-white">
        <div className="mx-auto max-w-5xl px-4 py-8">
          <h1 className="text-3xl font-bold">Relatórios das Muses</h1>
          <p className="mt-1 text-slate-300">O grupo das Muses — relatórios de contas criadas.</p>
          <div className="mt-6 flex gap-2">
            <button
              type="button"
              onClick={props.onGoToVault}
              className="rounded-lg bg-slate-800 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-700"
            >
              Minhas Contas
            </button>
            <span className="rounded-lg bg-white px-4 py-2 text-sm font-semibold text-slate-900">
              Relatórios
            </span>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-4 py-6">
        {error && (
          <p className="mb-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm font-semibold text-red-600">
            {error}
          </p>
        )}
        {notice && (
          <p className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm font-semibold text-emerald-700">
            {notice}
          </p>
        )}

        <section className="space-y-3">
          {loading && <p className="text-center text-sm text-slate-500">Carregando relatórios…</p>}
          {!loading && reports.length === 0 && (
            <p className="text-center text-sm text-slate-500">
              Nenhum relatório ainda — o primeiro aparece aqui.
            </p>
          )}
          {reports.map((r) => (
            <article key={r.id} className="rounded-2xl bg-white p-5 shadow">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-bold text-slate-900">{r.muse_name}</span>
                {isChefe(r.muse_name) && (
                  <span className="rounded bg-amber-400 px-2 py-0.5 text-[10px] font-extrabold tracking-wide text-slate-900">
                    CHEFE
                  </span>
                )}
                <span className="ml-auto text-xs text-slate-500">
                  {formatReportDate(r.created_at)}
                </span>
              </div>
              <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-relaxed text-slate-700">
                {r.content}
              </p>
              <div className="mt-4 border-t border-slate-100 pt-3">
                {registeringId === r.id ? (
                  props.vaultOpen ? (
                    <div className="space-y-2">
                      <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                        Cadastrar login e senha no cofre
                      </p>
                      <input
                        className={inputCls}
                        placeholder="Login (e-mail da conta)"
                        value={regLogin}
                        onChange={(e) => setRegLogin(e.target.value)}
                        maxLength={120}
                      />
                      <input
                        className={inputCls}
                        type="password"
                        placeholder="Senha"
                        value={regPassword}
                        onChange={(e) => setRegPassword(e.target.value)}
                        autoComplete="new-password"
                      />
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => saveFromReport(r)}
                          disabled={!regLogin.trim() || !regPassword}
                          className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
                        >
                          Salvar no cofre
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setRegisteringId(null);
                            setRegLogin("");
                            setRegPassword("");
                          }}
                          className="rounded-lg border border-slate-300 px-4 py-2 text-sm"
                        >
                          Cancelar
                        </button>
                      </div>
                    </div>
                  ) : (
                    <p className="text-sm text-slate-500">
                      Abra o cofre para cadastrar o login e a senha desta conta.
                    </p>
                  )
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setRegisteringId(r.id);
                      setRegLogin("");
                      setRegPassword("");
                    }}
                    className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-semibold"
                  >
                    Cadastrar login e senha
                  </button>
                )}
              </div>
            </article>
          ))}
        </section>

        <form onSubmit={sendReport} className="mt-6 rounded-2xl bg-white p-5 shadow">
          <h2 className="text-base font-bold">Novo relatório</h2>
          <div className="mt-3 space-y-3">
            <input
              className={inputCls}
              placeholder="Nome da Muse"
              value={museName}
              onChange={(e) => setMuseName(e.target.value)}
              maxLength={80}
            />
            <textarea
              className={inputCls}
              placeholder="Relatório…"
              rows={6}
              maxLength={REPORT_MAX_CHARS}
              value={content}
              onChange={(e) => setContent(e.target.value)}
            />
            <div className="flex items-center gap-3">
              <span className="flex-1 text-xs text-slate-500">
                {content.length.toLocaleString("pt-BR")} / 20.000 caracteres
              </span>
              <button
                type="submit"
                disabled={sending}
                className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
              >
                {sending ? "Enviando…" : "Enviar relatório"}
              </button>
            </div>
            <p className="text-center text-xs text-slate-500">
              Aberto, sem login — qualquer Muse do grupo pode postar. Não coloque senhas aqui.
            </p>
          </div>
        </form>
      </main>
    </div>
  );
}

/* ---------- criptografia do cofre (tudo local, nada vai para servidor) ---------- */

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

async function deriveKey(password: string, salt: Uint8Array): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations: 150000, hash: "SHA-256" },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

async function encryptAccounts(key: CryptoKey, accounts: Account[], salt: Uint8Array): Promise<VaultFile> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = new TextEncoder().encode(JSON.stringify(accounts));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, data);
  return { salt: bufToB64(salt), iv: bufToB64(iv), ct: bufToB64(ct) };
}

async function decryptAccounts(key: CryptoKey, vault: VaultFile): Promise<Account[]> {
  const pt = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: b64ToBuf(vault.iv) },
    key,
    b64ToBuf(vault.ct),
  );
  const parsed: unknown = JSON.parse(new TextDecoder().decode(pt));
  return Array.isArray(parsed) ? (parsed as Account[]) : [];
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

  const [form, setForm] = useState<FormState>(emptyForm);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [visiblePasswords, setVisiblePasswords] = useState<Record<string, boolean>>({});
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [onlySubs, setOnlySubs] = useState(false);
  const [view, setView] = useState<"contas" | "relatorios">("contas");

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

  async function handleUnlock(e: FormEvent) {
    e.preventDefault();
    setLockError("");
    const vault = readVault();
    if (!vault) {
      setLockError("Cofre não encontrado neste navegador.");
      return;
    }
    if (!window.crypto || !window.crypto.subtle) {
      setLockError("Este navegador não suporta criptografia. Abra o site em outro navegador.");
      return;
    }
    setBusy(true);
    try {
      const key = await deriveKey(masterPass, b64ToBuf(vault.salt));
      const list = await decryptAccounts(key, vault);
      keyRef.current = key;
      saltRef.current = b64ToBuf(vault.salt);
      setAccounts(list);
      setMasterPass("");
      setPhase("open");
    } catch {
      setLockError("Senha mestra incorreta. Tente novamente.");
    } finally {
      setBusy(false);
    }
  }

  function lock() {
    keyRef.current = null;
    saltRef.current = null;
    setAccounts([]);
    setForm(emptyForm);
    setShowForm(false);
    setEditingId(null);
    setVisiblePasswords({});
    setConfirmDeleteId(null);
    setMasterPass("");
    setLockError("");
    setPhase("locked");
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

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return accounts.filter((a) => {
      if (onlySubs && !a.isSubscription) return false;
      if (categoryFilter !== "all" && a.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        a.service.toLowerCase().includes(q) ||
        a.login.toLowerCase().includes(q) ||
        a.purpose.toLowerCase().includes(q)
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
    if (!form.service.trim() || !form.login.trim() || !form.password) return;
    if (editingId) {
      setAccounts((list) => list.map((a) => (a.id === editingId ? { ...a, ...form } : a)));
    } else {
      const account: Account = { ...form, id: uid(), createdAt: Date.now() };
      setAccounts((list) => [account, ...list]);
    }
    cancelForm();
  }

  // Relatório → conta no cofre: basta login e senha (o relatório já conta o resto).
  function saveAccountFromReport(login: string, password: string, notes: string) {
    const account: Account = {
      ...emptyForm,
      id: uid(),
      service: "Muse AI",
      login,
      password,
      notes,
      createdAt: Date.now(),
    };
    setAccounts((list) => [account, ...list]);
  }

  function removeAccount(id: string) {
    setAccounts((list) => list.filter((a) => a.id !== id));
    setConfirmDeleteId(null);
  }

  function toggleVisible(id: string) {
    setVisiblePasswords((v) => ({ ...v, [id]: !v[id] }));
  }

  const inputCls =
    "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-slate-900 focus:ring-1 focus:ring-slate-900";
  const labelCls = "mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500";

  // Relatórios ficam fora do cofre: qualquer Muse do grupo lê e posta sem a senha mestra.
  if (view === "relatorios") {
    return (
      <ReportsView
        vaultOpen={phase === "open"}
        onSaveAccount={saveAccountFromReport}
        onGoToVault={() => setView("contas")}
      />
    );
  }

  if (phase === "loading") {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-100 text-slate-900">
        <p className="text-sm text-slate-500">Carregando...</p>
      </div>
    );
  }

  if (phase === "setup") {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-100 px-4 text-slate-900">
        <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow">
          <div className="mb-4 flex gap-2">
            <span className="rounded-lg bg-slate-900 px-3 py-1.5 text-sm font-semibold text-white">
              Minhas Contas
            </span>
            <button
              type="button"
              onClick={() => setView("relatorios")}
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-semibold"
            >
              Relatórios
            </button>
          </div>
          <h1 className="text-2xl font-bold">Minhas Contas</h1>
          <p className="mt-2 text-sm text-slate-600">
            Crie uma <strong>senha mestra</strong>. Ela protege todas as suas contas: sem ela,
            ninguém abre o cofre — nem quem pegar seu celular ou computador.
          </p>
          <p className="mt-2 text-sm font-semibold text-red-600">
            Atenção: se você esquecer a senha mestra, não há como recuperar. Não existe
            “esqueci minha senha” aqui. Guarde-a bem.
          </p>
          {legacyCount > 0 && (
            <p className="mt-2 text-sm text-slate-600">
              {legacyCount} {legacyCount === 1 ? "conta" : "contas"} sem proteção
              {legacyCount === 1 ? " encontrada" : " encontradas"} neste navegador —{" "}
              {legacyCount === 1 ? "ela será" : "elas serão"} criptografadas com a nova senha
              mestra.
            </p>
          )}
          <form onSubmit={handleSetup} className="mt-5 space-y-4">
            <div>
              <label className={labelCls} htmlFor="master-new">
                Senha mestra (mínimo 8 caracteres)
              </label>
              <input
                id="master-new"
                className={inputCls}
                type="password"
                value={masterPass}
                onChange={(e) => setMasterPass(e.target.value)}
                autoComplete="new-password"
                required
              />
            </div>
            <div>
              <label className={labelCls} htmlFor="master-confirm">
                Confirme a senha mestra
              </label>
              <input
                id="master-confirm"
                className={inputCls}
                type="password"
                value={masterConfirm}
                onChange={(e) => setMasterConfirm(e.target.value)}
                autoComplete="new-password"
                required
              />
            </div>
            {lockError && <p className="text-sm font-semibold text-red-600">{lockError}</p>}
            <button
              type="submit"
              disabled={busy}
              className="w-full rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
            >
              {busy ? "Criando cofre..." : "Criar cofre protegido"}
            </button>
          </form>
          <div className="mt-4 border-t border-slate-200 pt-4 text-center">
            <p className="text-xs text-slate-500">Já tem um backup do cofre?</p>
            <button
              type="button"
              onClick={() => fileInputRef.current && fileInputRef.current.click()}
              className="mt-2 rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold"
            >
              Importar backup
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={(e) => handleImportFile(e.target.files ? e.target.files[0] : undefined)}
            />
            {importError && <p className="mt-2 text-sm font-semibold text-red-600">{importError}</p>}
          </div>
          {importCandidate && (
            <div className="mt-4 rounded-xl bg-amber-50 p-4 text-sm">
              <p className="font-semibold">Importar este backup?</p>
              <p className="mt-1 text-slate-600">
                O backup vai virar o cofre deste navegador. Para abri-lo você vai precisar da
                senha mestra dele.
              </p>
              <div className="mt-3 flex gap-2">
                <button
                  type="button"
                  onClick={confirmImport}
                  className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white"
                >
                  Sim, importar
                </button>
                <button
                  type="button"
                  onClick={cancelImport}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold"
                >
                  Cancelar
                </button>
              </div>
            </div>
          )}
          <p className="mt-4 text-center text-xs text-slate-500">
            Os dados ficam criptografados neste navegador e nunca saem dele. Nenhum dado seu vai
            para servidor nenhum.
          </p>
        </div>
      </div>
    );
  }

  if (phase === "locked") {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-100 px-4 text-slate-900">
        <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow">
          <div className="mb-4 flex gap-2">
            <span className="rounded-lg bg-slate-900 px-3 py-1.5 text-sm font-semibold text-white">
              Minhas Contas
            </span>
            <button
              type="button"
              onClick={() => setView("relatorios")}
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-semibold"
            >
              Relatórios
            </button>
          </div>
          <h1 className="text-2xl font-bold">Minhas Contas</h1>
          <p className="mt-2 text-sm text-slate-600">
            Cofre trancado. Digite sua senha mestra para abrir suas contas.
          </p>
          <form onSubmit={handleUnlock} className="mt-5 space-y-4">
            <div>
              <label className={labelCls} htmlFor="master-unlock">
                Senha mestra
              </label>
              <input
                id="master-unlock"
                className={inputCls}
                type="password"
                value={masterPass}
                onChange={(e) => setMasterPass(e.target.value)}
                autoComplete="current-password"
                required
              />
            </div>
            {lockError && <p className="text-sm font-semibold text-red-600">{lockError}</p>}
            <button
              type="submit"
              disabled={busy}
              className="w-full rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
            >
              {busy ? "Abrindo..." : "Abrir cofre"}
            </button>
          </form>
          <p className="mt-4 text-center text-xs text-slate-500">
            Sem a senha mestra ninguém abre — nem quem estiver com seu aparelho na mão.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-100 text-slate-900">
      <header className="bg-slate-900 text-white">
        <div className="mx-auto max-w-5xl px-4 py-8">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h1 className="text-3xl font-bold">Minhas Contas</h1>
              <p className="mt-1 text-slate-300">Seus logins e assinaturas em um só lugar.</p>
            </div>
            <button
              type="button"
              onClick={lock}
              className="shrink-0 rounded-lg bg-slate-800 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-700"
            >
              🔒 Bloquear
            </button>
          </div>
          <div className="mt-6 grid grid-cols-3 gap-3">
            <div className="rounded-xl bg-slate-800 p-4">
              <p className="text-xs uppercase tracking-wide text-slate-400">Contas</p>
              <p className="mt-1 text-2xl font-bold">{accounts.length}</p>
            </div>
            <div className="rounded-xl bg-slate-800 p-4">
              <p className="text-xs uppercase tracking-wide text-slate-400">Assinaturas</p>
              <p className="mt-1 text-2xl font-bold">{subCount}</p>
            </div>
            <div className="rounded-xl bg-slate-800 p-4">
              <p className="text-xs uppercase tracking-wide text-slate-400">Custo mensal estimado</p>
              <p className="mt-1 text-2xl font-bold">{brl(monthlyTotal)}</p>
            </div>
          </div>
          <div className="mt-6 flex gap-2">
            <span className="rounded-lg bg-white px-4 py-2 text-sm font-semibold text-slate-900">
              Minhas Contas
            </span>
            <button
              type="button"
              onClick={() => setView("relatorios")}
              className="rounded-lg bg-slate-800 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-700"
            >
              Relatórios
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4 py-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <input
            className={inputCls}
            type="search"
            placeholder="Buscar por serviço, login ou uso..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <select
            className={inputCls}
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
          >
            <option value="all">Todas as categorias</option>
            {categories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => setOnlySubs((v) => !v)}
            className={`shrink-0 rounded-lg px-4 py-2 text-sm font-semibold ${
              onlySubs ? "bg-emerald-600 text-white" : "bg-white text-slate-700 border border-slate-300"
            }`}
          >
            Só assinaturas
          </button>
          <button
            type="button"
            onClick={startNew}
            className="shrink-0 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white"
          >
            + Nova conta
          </button>
        </div>

        {showForm && (
          <form onSubmit={submitForm} className="mt-6 rounded-2xl bg-white p-5 shadow">
            <h2 className="text-lg font-bold">{editingId ? "Editar conta" : "Nova conta"}</h2>
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <div>
                <label className={labelCls} htmlFor="f-service">
                  Serviço *
                </label>
                <input
                  id="f-service"
                  className={inputCls}
                  value={form.service}
                  onChange={(e) => set("service", e.target.value)}
                  placeholder="Ex.: Netflix, Google Drive, Muse"
                  required
                />
              </div>
              <div>
                <label className={labelCls} htmlFor="f-login">
                  E-mail / login *
                </label>
                <input
                  id="f-login"
                  className={inputCls}
                  value={form.login}
                  onChange={(e) => set("login", e.target.value)}
                  placeholder="Ex.: voce@email.com"
                  required
                />
              </div>
              <div>
                <label className={labelCls} htmlFor="f-password">
                  Senha *
                </label>
                <div className="flex gap-2">
                  <input
                    id="f-password"
                    className={inputCls}
                    type={showPassword ? "text" : "password"}
                    value={form.password}
                    onChange={(e) => set("password", e.target.value)}
                    placeholder="Sua senha"
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    className="shrink-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    {showPassword ? "Ocultar" : "Mostrar"}
                  </button>
                </div>
              </div>
              <div>
                <label className={labelCls} htmlFor="f-url">
                  Link de acesso
                </label>
                <input
                  id="f-url"
                  className={inputCls}
                  value={form.url}
                  onChange={(e) => set("url", e.target.value)}
                  placeholder="Ex.: https://conta.exemplo.com"
                />
              </div>
              <div>
                <label className={labelCls} htmlFor="f-purpose">
                  Para que serve
                </label>
                <input
                  id="f-purpose"
                  className={inputCls}
                  value={form.purpose}
                  onChange={(e) => set("purpose", e.target.value)}
                  placeholder="Ex.: streaming da família"
                />
              </div>
              <div>
                <label className={labelCls} htmlFor="f-category">
                  Categoria
                </label>
                <input
                  id="f-category"
                  className={inputCls}
                  list="categorias"
                  value={form.category}
                  onChange={(e) => set("category", e.target.value)}
                  placeholder="Ex.: Streaming"
                />
                <datalist id="categorias">
                  {SUGGESTED_CATEGORIES.map((c) => (
                    <option key={c} value={c} />
                  ))}
                  {categories.map((c) => (
                    <option key={c} value={c} />
                  ))}
                </datalist>
              </div>
              <div className="sm:col-span-2">
                <label className={labelCls} htmlFor="f-notes">
                  Observações
                </label>
                <textarea
                  id="f-notes"
                  className={inputCls}
                  rows={2}
                  value={form.notes}
                  onChange={(e) => set("notes", e.target.value)}
                  placeholder="Qualquer detalhe útil sobre essa conta"
                />
              </div>
              <label className="flex items-center gap-2 text-sm font-medium sm:col-span-2">
                <input
                  type="checkbox"
                  checked={form.isSubscription}
                  onChange={(e) => set("isSubscription", e.target.checked)}
                  className="h-4 w-4"
                />
                É uma assinatura paga
              </label>
              {form.isSubscription && (
                <>
                  <div>
                    <label className={labelCls} htmlFor="f-plan">
                      Plano
                    </label>
                    <input
                      id="f-plan"
                      className={inputCls}
                      value={form.plan}
                      onChange={(e) => set("plan", e.target.value)}
                      placeholder="Ex.: Premium, Família"
                    />
                  </div>
                  <div>
                    <label className={labelCls} htmlFor="f-price">
                      Preço
                    </label>
                    <input
                      id="f-price"
                      className={inputCls}
                      inputMode="decimal"
                      value={form.price}
                      onChange={(e) => set("price", e.target.value)}
                      placeholder="Ex.: 19,90"
                    />
                  </div>
                  <div>
                    <label className={labelCls} htmlFor="f-cycle">
                      Cobrança
                    </label>
                    <select
                      id="f-cycle"
                      className={inputCls}
                      value={form.cycle}
                      onChange={(e) => set("cycle", e.target.value as Cycle)}
                    >
                      <option value="monthly">Mensal</option>
                      <option value="yearly">Anual</option>
                    </select>
                  </div>
                  <div>
                    <label className={labelCls} htmlFor="f-renewal">
                      Renovação
                    </label>
                    <input
                      id="f-renewal"
                      className={inputCls}
                      type="date"
                      value={form.renewal}
                      onChange={(e) => set("renewal", e.target.value)}
                    />
                  </div>
                </>
              )}
            </div>
            <div className="mt-5 flex gap-3">
              <button
                type="submit"
                className="rounded-lg bg-slate-900 px-5 py-2 text-sm font-semibold text-white"
              >
                {editingId ? "Salvar alterações" : "Adicionar conta"}
              </button>
              <button
                type="button"
                onClick={cancelForm}
                className="rounded-lg border border-slate-300 bg-white px-5 py-2 text-sm font-semibold"
              >
                Cancelar
              </button>
            </div>
          </form>
        )}

        {filtered.length === 0 ? (
          <div className="mt-6 rounded-2xl bg-white p-8 text-center shadow">
            <p className="text-lg font-semibold">
              {accounts.length === 0 ? "Nenhuma conta cadastrada ainda." : "Nada encontrado com esses filtros."}
            </p>
            <p className="mt-1 text-sm text-slate-500">
              {accounts.length === 0
                ? "Clique em Nova conta para adicionar a primeira."
                : "Tente outra busca ou limpe os filtros."}
            </p>
          </div>
        ) : (
          <div className="mt-6 grid gap-4 md:grid-cols-2">
            {filtered.map((a) => (
              <article key={a.id} className="rounded-2xl bg-white p-5 shadow">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h2 className="text-lg font-bold">{a.service}</h2>
                    {a.purpose && <p className="text-sm text-slate-500">{a.purpose}</p>}
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    {a.category && (
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">
                        {a.category}
                      </span>
                    )}
                    {a.isSubscription && (
                      <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-medium text-emerald-700">
                        Assinatura
                      </span>
                    )}
                  </div>
                </div>

                <div className="mt-4 space-y-2 text-sm">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500">Login</span>
                    <span className="flex items-center gap-2">
                      <span className="break-all font-medium">{a.login}</span>
                      <button
                        type="button"
                        onClick={() => copyText(`login-${a.id}`, a.login)}
                        className="rounded border border-slate-300 px-2 py-0.5 text-xs"
                      >
                        {copiedKey === `login-${a.id}` ? "Copiado!" : "Copiar"}
                      </button>
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500">Senha</span>
                    <span className="flex items-center gap-2">
                      <span className="font-medium">
                        {visiblePasswords[a.id] ? a.password : "••••••••"}
                      </span>
                      <button
                        type="button"
                        onClick={() => toggleVisible(a.id)}
                        className="rounded border border-slate-300 px-2 py-0.5 text-xs"
                      >
                        {visiblePasswords[a.id] ? "Ocultar" : "Mostrar"}
                      </button>
                      <button
                        type="button"
                        onClick={() => copyText(`pass-${a.id}`, a.password)}
                        className="rounded border border-slate-300 px-2 py-0.5 text-xs"
                      >
                        {copiedKey === `pass-${a.id}` ? "Copiado!" : "Copiar"}
                      </button>
                    </span>
                  </div>
                  {a.url && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-500">Acesso</span>
                      <a
                        href={withProtocol(a.url)}
                        target="_blank"
                        rel="noreferrer"
                        className="rounded bg-slate-900 px-3 py-1 text-xs font-semibold text-white"
                      >
                        Acessar
                      </a>
                    </div>
                  )}
                  {a.isSubscription && (
                    <div className="rounded-lg bg-emerald-50 p-3 text-sm">
                      <p>
                        <span className="text-slate-500">Plano: </span>
                        <span className="font-medium">{a.plan || "—"}</span>
                      </p>
                      <p>
                        <span className="text-slate-500">Preço: </span>
                        <span className="font-medium">
                          {a.price ? brl(parseFloat(a.price.replace(",", ".")) || 0) : "—"}
                          {a.price ? (a.cycle === "yearly" ? " / ano" : " / mês") : ""}
                        </span>
                      </p>
                      <p>
                        <span className="text-slate-500">Renovação: </span>
                        <span className="font-medium">{formatDate(a.renewal)}</span>
                      </p>
                    </div>
                  )}
                  {a.notes && <p className="text-slate-500">{a.notes}</p>}
                </div>

                <div className="mt-4 flex gap-2 border-t border-slate-100 pt-4">
                  {confirmDeleteId === a.id ? (
                    <>
                      <button
                        type="button"
                        onClick={() => removeAccount(a.id)}
                        className="rounded-lg bg-red-600 px-3 py-1.5 text-sm font-semibold text-white"
                      >
                        Confirmar exclusão
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                      >
                        Cancelar
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => startEdit(a)}
                        className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-semibold"
                      >
                        Editar
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(a.id)}
                        className="rounded-lg border border-red-200 px-3 py-1.5 text-sm font-semibold text-red-600"
                      >
                        Excluir
                      </button>
                    </>
                  )}
                </div>
              </article>
            ))}
          </div>
        )}

        <div className="mt-6 rounded-2xl bg-white p-5 shadow">
          <h2 className="text-base font-bold">Backup do cofre</h2>
          <p className="mt-1 text-sm text-slate-500">
            O backup é o cofre criptografado — só abre com a senha mestra. Guarde o arquivo em
            um lugar seguro para não perder suas contas se trocar de aparelho ou limpar o
            navegador.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={exportBackup}
              className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white"
            >
              Exportar backup
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current && fileInputRef.current.click()}
              className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold"
            >
              Importar backup
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={(e) => handleImportFile(e.target.files ? e.target.files[0] : undefined)}
            />
          </div>
          {importError && <p className="mt-2 text-sm font-semibold text-red-600">{importError}</p>}
          {importCandidate && (
            <div className="mt-3 rounded-xl bg-amber-50 p-4 text-sm">
              <p className="font-semibold">Importar este backup?</p>
              <p className="mt-1 text-slate-600">
                O cofre atual deste navegador será substituído pelo backup. Para abri-lo você
                vai precisar da senha mestra dele.
              </p>
              <div className="mt-3 flex gap-2">
                <button
                  type="button"
                  onClick={confirmImport}
                  className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white"
                >
                  Sim, importar
                </button>
                <button
                  type="button"
                  onClick={cancelImport}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold"
                >
                  Cancelar
                </button>
              </div>
            </div>
          )}
        </div>

        <p className="mt-8 text-center text-xs text-slate-500">
          Cofre protegido por senha mestra. Os dados ficam criptografados neste navegador e nunca
          saem dele. O cofre bloqueia sozinho após 5 minutos sem uso.
        </p>
      </main>
    </div>
  );
}
