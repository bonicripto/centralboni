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
  // Conta de uso próprio do Vítor (aba "Minhas"). Quando marcada, a conta
  // nunca vai para "Vendidas", mesmo que já tenha sido vendida antes.
  mine?: boolean;
  // Conta danificada (aba "Danificados"): pode vir de qualquer estágio —
  // Criadas, Verificadas, Minhas ou Vendidas. Marcar como danificado não
  // apaga os outros marcadores, então desfazer volta a conta para a aba
  // de onde ela veio.
  damaged?: boolean;
  // Quando a conta foi fixada no topo (milissegundos). Sem valor = não fixada.
  // Fica dentro do cofre criptografado, então a fixação sincroniza na nuvem
  // junto com as contas e vale em qualquer navegador com a mesma senha mestra.
  pinnedAt?: number;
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
// ID derivado da senha mestra. A chave pública (anon/publishable) vai embutida
// no JS do site por desenho — ela só permite ler e gravar cofres criptografados.
// O servidor nunca vê a senha mestra nem as contas.
// Configuração por ambiente (ver .env.example; nunca commitar valores reais):
//   VITE_SUPABASE_URL, VITE_SUPABASE_PUBLISHABLE_KEY
// Sem elas, o app segue só com o cofre local (modo offline).
const SUPABASE_URL = import.meta.env["VITE_SUPABASE_URL"] as string | undefined;
const SUPABASE_ANON_KEY = import.meta.env["VITE_SUPABASE_PUBLISHABLE_KEY"] as string | undefined;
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

/* O e-mail temporário (tuan89.site) só tem caixa para @tuan89.site e @shoptoolgiare.com.
   O link ?email= já abre a caixa certa direto, sem precisar digitar o endereço. */
function tempMailUrl(login: string): string {
  const email = login.trim().toLowerCase();
  if (!email) return "";
  if (!(email.endsWith("@tuan89.site") || email.endsWith("@shoptoolgiare.com"))) return "";
  return `https://tuan89.site/?email=${encodeURIComponent(email)}`;
}

// Mensagem padrão de transferência da conta (modelo do Vítor, 2026-11-25):
// só o e-mail (login) e o link da caixa de entrada variam por conta. O
// botão "Copiar mensagem" copia exatamente este texto, pronto para colar
// no chat de quem comprou a conta. Conta sem caixa tuan89/shoptoolgiare
// não tem link — o passo 3 sai sem ele.
export function transferMessage(a: Account): string {
  const inbox = tempMailUrl(a.login);
  const step3 = inbox
    ? `*3- Quando pedir o código de 6 dígitos você vai entrar em* ${inbox}`
    : "*3- Quando pedir o código de 6 dígitos você vai entrar em*";
  return [
    "*1- Entre na* http://muse.ai",
    "",
    "*2- Seu email pra acessar a Muse:*",
    a.login,
    "",
    step3,
    "",
    "*4- Copiar o código gerado e colar na página da Muse*",
    "",
    "*5- Seja Feliz!*",
  ].join("\n");
}

function formatDate(iso: string): string {
  if (!iso) return "—";
  const parts = iso.split("-");
  if (parts.length !== 3) return iso;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

// Ordem da lista: contas fixadas primeiro, na ordem em que foram fixadas
// (a primeira fixada fica no topo, a segunda em segundo lugar, e assim por
// diante); as demais mantêm a ordem atual. Não altera a lista recebida.
export function sortAccounts(list: Account[]): Account[] {
  return [...list]
    .map((a, i) => ({ a, i }))
    .sort((x, y) => {
      const px = x.a.pinnedAt ?? Infinity;
      const py = y.a.pinnedAt ?? Infinity;
      if (px !== py) return px - py;
      return x.i - y.i;
    })
    .map(({ a }) => a);
}

// Posição de cada conta fixada no topo (1 = topo), calculada sobre a lista
// ordenada. Contas não fixadas não aparecem no mapa.
export function pinnedRanks(list: Account[]): Record<string, number> {
  const ranks: Record<string, number> = {};
  sortAccounts(list).forEach((a, i) => {
    if (a.pinnedAt !== undefined) ranks[a.id] = i + 1;
  });
  return ranks;
}

// As cinco abas de categorias do cofre — cada uma é como um banco separado:
// uma conta só aparece em uma aba por vez, nunca misturada com as outras.
// A sexta aba, "Todas", é só uma visão: mostra todas as contas juntas, sem
// tirar nenhuma da sua categoria.
export type AccountTab = "minhas" | "criadas" | "verificadas" | "vendidas" | "danificados";

// Aba da interface: uma das cinco categorias ou a visão "Todas".
export type TabId = AccountTab | "todas";

export const TABS: { id: TabId; label: string }[] = [
  { id: "todas", label: "Todas" },
  { id: "vendidas", label: "Vendidas" },
  { id: "minhas", label: "Minhas" },
  { id: "criadas", label: "Criadas" },
  { id: "verificadas", label: "Verificadas" },
  { id: "danificados", label: "Danificados" },
];

// Contas visíveis numa aba: "Todas" mostra tudo; as outras filtram pela
// categoria da conta. As ações do cartão seguem a categoria da conta
// (tabActions), não a aba ativa — em "Todas" cada conta mostra as ações
// da sua própria categoria.
export function visibleAccounts(tab: TabId, accounts: Account[]): Account[] {
  if (tab === "todas") return accounts;
  return accounts.filter((a) => accountTab(a) === tab);
}

// Ciclo de vida da conta: danificado vence tudo — uma conta marcada como
// danificada vai para "Danificados" venha de onde vier (Criadas,
// Verificadas, Minhas ou Vendidas); uso próprio vence a venda (marcada
// como minha, ela não vai para "Vendidas"); vendida vence a verificação;
// verificada vence a criação. Conta nova, sem nenhum marcador, cai em
// "Criadas". Uma conta vendida sempre carrega o selo de verificada junto
// (a venda verifica — não existe venda sem verificação), então
// "vendidas" implica verificada.
export function accountTab(a: Account): AccountTab {
  if (a.damaged) return "danificados";
  if (a.mine) return "minhas";
  if (a.sold) return "vendidas";
  if (a.verified) return "verificadas";
  return "criadas";
}

// Fluxo travado das contas (decisão do Vítor): Criadas → Verificadas →
// Minhas OU Vendidas, com dois atalhos direto de Criadas: vender e pegar
// para si — os dois verificam a conta junto (não existe venda nem conta
// minha sem verificação). A verificação é só de ida: não há como
// desverificar; voltar só acontece desfazendo a última decisão (desmarcar
// como minha / desfazer venda), e a conta volta para Verificadas.
// Danificado é a exceção que sai do fluxo: em qualquer estágio, em
// qualquer aba, a conta pode ser marcada como danificada e vai para
// "Danificados". Desfazer volta a conta para a aba de onde ela veio.
export type AccountAction =
  | "verify"
  | "sell"
  | "take"
  | "untake"
  | "unsell"
  | "editSale"
  | "damage"
  | "undamage";

export function tabActions(tab: AccountTab): AccountAction[] {
  switch (tab) {
    case "criadas":
      return ["verify", "sell", "take", "damage"];
    case "verificadas":
      return ["take", "sell", "damage"];
    case "minhas":
      return ["untake", "damage"];
    case "vendidas":
      return ["unsell", "editSale", "damage"];
    case "danificados":
      return ["undamage"];
  }
}

// Vender sempre verifica junto: não existe venda sem verificação. Vender
// também tira a conta de "Minhas".
export function sellAccount(a: Account, soldTo: string): Account {
  const { mine: _removed, ...rest } = a;
  return { ...rest, sold: true, soldTo, verified: true };
}

// Pegar para mim: vai para "Minhas" e desfaz a venda, se houver. Pegar
// para si também verifica junto (igual à venda): não existe conta minha
// sem verificação.
export function takeAccount(a: Account): Account {
  return { ...a, mine: true, sold: false, soldTo: "", verified: true };
}

// Desmarcar como minha: volta para "Verificadas" (a verificação continua).
export function untakeAccount(a: Account): Account {
  const { mine: _removed, ...rest } = a;
  return rest;
}

// Desfazer venda: volta para "Verificadas" (a verificação continua).
export function unsellAccount(a: Account): Account {
  return { ...a, sold: false, soldTo: "" };
}

// Marcar como danificado: vai para "Danificados" venha de onde vier.
// Não apaga nenhum outro marcador (minha, vendida, verificada), então
// desfazer volta a conta para a aba de onde ela veio.
export function damageAccount(a: Account): Account {
  return { ...a, damaged: true };
}

// Desfazer danificado: tira o marcador e a conta volta para a aba de
// onde ela veio, conforme os marcadores que foram preservados.
export function undamageAccount(a: Account): Account {
  const { damaged: _removed, ...rest } = a;
  return rest;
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
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) return null;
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
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) return false;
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
  // Aba inicial: "Verificadas" (decisão do Vítor, 24/11).
  const [activeTab, setActiveTab] = useState<TabId>("verificadas");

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

  // Bloqueia sozinho após 5 minutos sem uso.
  // Uso é qualquer interação real: clique, tecla, toque, rolagem e movimento
  // do mouse. Antes só clique/tecla/toque contavam — bastava ficar 5 min
  // lendo e rolando a lista que o cofre trancava "do nada" e as listas
  // sumiam da tela. Aos 4m30s aparece um aviso com 30 s para continuar.
  const [lockWarning, setLockWarning] = useState(false);
  useEffect(() => {
    if (phase !== "open") return;
    let timer = window.setTimeout(() => lock(), 5 * 60 * 1000);
    let warnTimer = window.setTimeout(() => setLockWarning(true), 4 * 60 * 1000 + 30 * 1000);
    let lastReset = 0;
    const reset = () => {
      // mousemove dispara sem parar: rearma no máximo 1× a cada 5 s.
      const now = Date.now();
      if (now - lastReset < 5000) return;
      lastReset = now;
      window.clearTimeout(timer);
      window.clearTimeout(warnTimer);
      setLockWarning(false);
      timer = window.setTimeout(() => lock(), 5 * 60 * 1000);
      warnTimer = window.setTimeout(() => setLockWarning(true), 4 * 60 * 1000 + 30 * 1000);
    };
    const events = ["mousedown", "keydown", "touchstart", "wheel", "scroll", "mousemove"];
    events.forEach((ev) => window.addEventListener(ev, reset, { passive: true }));
    return () => {
      window.clearTimeout(timer);
      window.clearTimeout(warnTimer);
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

  const tabCounts = useMemo(() => {
    const counts: Record<TabId, number> = { minhas: 0, criadas: 0, verificadas: 0, vendidas: 0, danificados: 0, todas: 0 };
    accounts.forEach((a) => {
      counts[accountTab(a)] += 1;
    });
    counts.todas = accounts.length;
    return counts;
  }, [accounts]);

  // Contas da aba ativa, antes da busca e dos outros filtros.
  const tabList = useMemo(
    () => visibleAccounts(activeTab, accounts),
    [accounts, activeTab],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = tabList.filter((a) => {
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
    // Fixadas no topo primeiro, na ordem da fixação; as demais como antes.
    // A fixação vale dentro da aba ativa — em "Todas", as fixadas de todas
    // as categorias sobem juntas.
    return sortAccounts(list);
  }, [tabList, search, categoryFilter, onlySubs]);

  // Posição de cada conta fixada (1 = topo), calculada dentro da aba ativa,
  // para mostrar no selo da conta. Fixados de outras abas não entram —
  // em "Todas", entram os fixados de todas as categorias.
  const ranks = useMemo(() => pinnedRanks(filtered), [filtered]);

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
      // Conta nova cai na aba "Criadas": abre a aba para ela aparecer na hora.
      setActiveTab("criadas");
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
      list.map((x) => (x.id === a.id ? sellAccount(x, soldToInput.trim()) : x)),
    );
    setSoldFormId(null);
    setSoldToInput("");
  }

  function clearSold(a: Account) {
    setAccounts((list) => list.map((x) => (x.id === a.id ? unsellAccount(x) : x)));
  }

  // Marcar como verificado é só um selo, sem pedir nada: salva pelo mesmo
  // auto-save das outras mudanças (o efeito que observa `accounts`).
  function setVerified(a: Account, value: boolean) {
    setAccounts((list) =>
      list.map((x) => (x.id === a.id ? { ...x, verified: value } : x)),
    );
  }

  // Marcar como minha (uso próprio): a conta vai para a aba "Minhas" e não
  // vai para "Vendidas" — marcar como minha desfaz a venda. Desmarcar volta
  // a conta para "Verificadas" ou "Criadas", conforme a verificação.
  function setMine(a: Account, value: boolean) {
    setAccounts((list) =>
      list.map((x) => {
        if (x.id !== a.id) return x;
        return value ? takeAccount(x) : untakeAccount(x);
      }),
    );
  }

  // Marcar como danificado: a conta vai para "Danificados" venha de onde
  // vier. Desfazer volta a conta para a aba de onde ela veio, porque os
  // outros marcadores são preservados.
  function setDamaged(a: Account, value: boolean) {
    setAccounts((list) =>
      list.map((x) => {
        if (x.id !== a.id) return x;
        return value ? damageAccount(x) : undamageAccount(x);
      }),
    );
  }

  // Fixar no topo: a primeira fixada fica no topo, a segunda em segundo lugar,
  // e assim por diante (a ordem é a hora da fixação). Desafixar volta a conta
  // para a ordem normal. Salva pelo mesmo auto-save das outras mudanças —
  // vai para a nuvem junto com o cofre, então vale em qualquer navegador.
  function togglePin(a: Account) {
    setAccounts((list) =>
      list.map((x) => {
        if (x.id !== a.id) return x;
        if (x.pinnedAt) {
          // Desafixar: tira o campo em vez de gravar undefined (o tsconfig
          // usa exactOptionalPropertyTypes).
          const { pinnedAt: _removed, ...rest } = x;
          return rest;
        }
        return { ...x, pinnedAt: Date.now() };
      }),
    );
  }

  function toggleVisible(id: string) {
    setVisiblePasswords((v) => ({ ...v, [id]: !v[id] }));
  }

  const inputCls =
    "w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-base text-zinc-100 sm:text-sm outline-none placeholder:text-zinc-500 focus:border-amber-400 focus:ring-1 focus:ring-amber-400";
  const labelCls = "mb-1 block text-xs font-semibold uppercase tracking-wide text-zinc-400";

  if (phase === "loading") {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-zinc-950 text-zinc-100">
        <p className="text-sm text-zinc-400">Carregando...</p>
      </div>
    );
  }

  if (phase === "setup") {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-zinc-950 px-4 text-zinc-100">
        <div className="w-full max-w-md rounded-2xl border border-zinc-800 bg-zinc-900 p-6 shadow">
          <p className="text-xs font-bold uppercase tracking-[0.2em] text-amber-400">Cofre protegido</p>
          <h1 className="mt-1 text-2xl font-extrabold tracking-tight text-zinc-50">Minhas <span className="text-amber-400">Contas</span></h1>
          <p className="mt-2 text-sm text-zinc-400">
            Crie uma <strong>senha mestra</strong>. Ela protege todas as suas contas: sem ela,
            ninguém abre o cofre — nem quem pegar seu celular ou computador.
          </p>
          <p className="mt-2 text-sm font-semibold text-red-400">
            Atenção: se você esquecer a senha mestra, não há como recuperar. Não existe
            “esqueci minha senha” aqui. Guarde-a bem.
          </p>
          {legacyCount > 0 && (
            <p className="mt-2 text-sm text-zinc-400">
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
            {lockError && <p className="text-sm font-semibold text-red-400">{lockError}</p>}
            <button
              type="submit"
              disabled={busy}
              className="w-full rounded-lg bg-amber-400 px-4 py-2 text-sm font-semibold text-zinc-950 transition-colors hover:bg-amber-300 disabled:opacity-50"
            >
              {busy ? "Criando cofre..." : "Criar cofre protegido"}
            </button>
          </form>
          <div className="mt-4 border-t border-zinc-800 pt-4 text-center">
            <p className="text-xs text-zinc-400">Já tem um cofre com uma senha mestra?</p>
            <form onSubmit={(e) => void handleUnlock(e, existingPass)} className="mt-2 space-y-2">
              <input
                className={inputCls}
                type="password"
                value={existingPass}
                onChange={(e) => setExistingPass(e.target.value)}
                placeholder="Digite a senha mestra do cofre"
                autoComplete="current-password"
                required
              />
              <button
                type="submit"
                disabled={busy}
                className="w-full rounded-lg border border-zinc-700 px-4 py-2 text-sm font-semibold text-zinc-200 transition-colors hover:border-zinc-500 disabled:opacity-50"
              >
                {busy ? "Abrindo cofre..." : "Abrir meu cofre"}
              </button>
            </form>
            {lockError && <p className="mt-2 text-sm font-semibold text-red-400">{lockError}</p>}
          </div>
          <div className="mt-4 border-t border-zinc-800 pt-4 text-center">
            <p className="text-xs text-zinc-400">Já tem um backup do cofre?</p>
            <button
              type="button"
              onClick={() => fileInputRef.current && fileInputRef.current.click()}
              className="mt-2 rounded-lg border border-zinc-700 px-4 py-2 text-sm font-semibold text-zinc-200 transition-colors hover:border-zinc-500"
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
            {importError && <p className="mt-2 text-sm font-semibold text-red-400">{importError}</p>}
          </div>
          {importCandidate && (
            <div className="mt-4 rounded-xl border border-amber-400/20 bg-amber-400/10 p-4 text-sm text-zinc-200">
              <p className="font-semibold">Importar este backup?</p>
              <p className="mt-1 text-zinc-400">
                O backup vai virar o cofre deste navegador. Para abri-lo você vai precisar da
                senha mestra dele.
              </p>
              <div className="mt-3 flex gap-2">
                <button
                  type="button"
                  onClick={confirmImport}
                  className="rounded-lg bg-amber-400 px-4 py-2 text-sm font-semibold text-zinc-950 transition-colors hover:bg-amber-300"
                >
                  Sim, importar
                </button>
                <button
                  type="button"
                  onClick={cancelImport}
                  className="rounded-lg border border-zinc-700 px-4 py-2 text-sm font-semibold text-zinc-200 transition-colors hover:border-zinc-500"
                >
                  Cancelar
                </button>
              </div>
            </div>
          )}
          <p className="mt-4 text-center text-xs text-zinc-500">
            O cofre criptografado é guardado na nuvem e identificado pela sua senha mestra:
            qualquer navegador com a mesma senha vê as mesmas contas. O servidor nunca vê sua
            senha nem suas contas.
          </p>
        </div>
      </div>
    );
  }

  if (phase === "locked") {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-zinc-950 px-4 text-zinc-100">
        <div className="w-full max-w-md rounded-2xl border border-zinc-800 bg-zinc-900 p-6 shadow">
          <p className="text-xs font-bold uppercase tracking-[0.2em] text-amber-400">Cofre protegido</p>
          <h1 className="mt-1 text-2xl font-extrabold tracking-tight text-zinc-50">Minhas <span className="text-amber-400">Contas</span></h1>
          <p className="mt-2 text-sm text-zinc-400">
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
            {lockError && <p className="text-sm font-semibold text-red-400">{lockError}</p>}
            <button
              type="submit"
              disabled={busy}
              className="w-full rounded-lg bg-amber-400 px-4 py-2 text-sm font-semibold text-zinc-950 transition-colors hover:bg-amber-300 disabled:opacity-50"
            >
              {busy ? "Abrindo..." : "Abrir cofre"}
            </button>
          </form>
          <p className="mt-4 text-center text-xs text-zinc-500">
            Sem a senha mestra ninguém abre — nem quem estiver com seu aparelho na mão.
          </p>
          <div className="mt-4 border-t border-zinc-800 pt-4 text-center">
            <p className="text-xs text-zinc-400">Tem um backup do cofre?</p>
            <button
              type="button"
              onClick={() => fileInputRef.current && fileInputRef.current.click()}
              className="mt-2 rounded-lg border border-zinc-700 px-4 py-2 text-sm font-semibold text-zinc-200 transition-colors hover:border-zinc-500"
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
            {importError && <p className="mt-2 text-sm font-semibold text-red-400">{importError}</p>}
          </div>
          {importCandidate && (
            <div className="mt-4 rounded-xl border border-amber-400/20 bg-amber-400/10 p-4 text-sm text-zinc-200">
              <p className="font-semibold">Importar este backup?</p>
              <p className="mt-1 text-zinc-400">
                O backup vai virar o cofre deste navegador. Para abri-lo você vai precisar da
                senha mestra dele.
              </p>
              <div className="mt-3 flex gap-2">
                <button
                  type="button"
                  onClick={confirmImport}
                  className="rounded-lg bg-amber-400 px-4 py-2 text-sm font-semibold text-zinc-950 transition-colors hover:bg-amber-300"
                >
                  Sim, importar
                </button>
                <button
                  type="button"
                  onClick={cancelImport}
                  className="rounded-lg border border-zinc-700 px-4 py-2 text-sm font-semibold text-zinc-200 transition-colors hover:border-zinc-500"
                >
                  Cancelar
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-dvh bg-zinc-950 text-zinc-100">
      {lockWarning && (
        <div className="sticky top-0 z-50 border-b border-amber-400/40 bg-amber-400 px-4 py-3 text-center text-sm font-semibold text-zinc-950">
          O cofre vai trancar em 30 segundos por inatividade.
          <button
            type="button"
            onClick={() => setLockWarning(false)}
            className="ml-3 rounded-lg bg-zinc-950 px-3 py-1 text-xs font-bold text-amber-300"
          >
            Continuar aqui
          </button>
        </div>
      )}
      <header className="border-b border-amber-400/20 bg-zinc-950 text-zinc-100">
        <div className="mx-auto max-w-5xl px-4 py-6 sm:py-8">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between sm:gap-3">
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.2em] text-amber-400">Cofre protegido</p>
              <h1 className="mt-1 text-3xl font-extrabold tracking-tight text-zinc-50">Minhas <span className="text-amber-400">Contas</span></h1>
              <p className="mt-1 text-zinc-400">Seus logins e assinaturas em um só lugar.</p>
              {syncStatus === "syncing" && <p className="mt-1 text-xs text-zinc-400">Sincronizando com a nuvem...</p>}
              {syncStatus === "ok" && <p className="mt-1 text-xs text-emerald-300">Sincronizado com a nuvem — o mesmo cofre em qualquer navegador com a mesma senha.</p>}
              {syncStatus === "offline" && <p className="mt-1 text-xs text-amber-300">Sem conexão com a nuvem — salvo só neste navegador por enquanto.</p>}
              {syncMsg && <p className="mt-1 text-xs text-zinc-300">{syncMsg}</p>}
            </div>
            <div className="flex flex-wrap gap-2 sm:shrink-0">
              <a
                href="http://tuan89.site"
                target="_blank"
                rel="noreferrer"
                className="rounded-lg border border-zinc-700 px-4 py-2 text-sm font-semibold text-zinc-100 transition-colors hover:border-amber-400/60 hover:text-amber-300"
              >
                Abrir e-mail
              </a>
              <button
                type="button"
                onClick={() => void handleSyncNow()}
                className="rounded-lg bg-amber-400 px-4 py-2 text-sm font-semibold text-zinc-950 transition-colors hover:bg-amber-300"
              >
                Salvar na nuvem
              </button>
              <button
                type="button"
                onClick={lock}
                className="rounded-lg bg-zinc-800 px-4 py-2 text-sm font-semibold text-zinc-100 transition-colors hover:bg-zinc-700"
              >
                🔒 Bloquear
              </button>
            </div>
          </div>
          <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            <div className="rounded-xl border border-zinc-800 bg-zinc-900 p-4">
              <p className="text-xs uppercase tracking-wide text-zinc-400">Contas</p>
              <p className="mt-1 text-2xl font-bold text-zinc-50">{accounts.length}</p>
            </div>
            <div className="rounded-xl border border-zinc-800 bg-zinc-900 p-4">
              <p className="text-xs uppercase tracking-wide text-zinc-400">Assinaturas</p>
              <p className="mt-1 text-2xl font-bold text-zinc-50">{subCount}</p>
            </div>
            <div className="rounded-xl border border-zinc-800 bg-zinc-900 p-4">
              <p className="text-xs uppercase tracking-wide text-zinc-400">Vendidas</p>
              <p className="mt-1 text-2xl font-bold text-zinc-50">{soldCount}</p>
            </div>
            <div className="rounded-xl border border-zinc-800 bg-zinc-900 p-4">
              <p className="text-xs uppercase tracking-wide text-zinc-400">Verificadas</p>
              <p className="mt-1 text-2xl font-bold text-zinc-50">{verifiedCount}</p>
            </div>
            <div className="rounded-xl border border-zinc-800 bg-zinc-900 p-4">
              <p className="text-xs uppercase tracking-wide text-zinc-400">Custo mensal estimado</p>
              <p className="mt-1 text-xl font-bold text-zinc-50 sm:text-2xl">{brl(monthlyTotal)}</p>
            </div>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4 py-6">
        <div className="flex flex-wrap gap-2" role="tablist" aria-label="Categorias de contas">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={activeTab === t.id}
              onClick={() => setActiveTab(t.id)}
              className={`rounded-lg px-4 py-2 text-sm font-semibold transition-colors ${
                activeTab === t.id
                  ? "bg-amber-400 text-zinc-950"
                  : "border border-zinc-700 bg-zinc-900 text-zinc-300 hover:border-zinc-500"
              }`}
            >
              {t.label} ({tabCounts[t.id]})
            </button>
          ))}
        </div>

        <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center">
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
            className={`shrink-0 rounded-lg px-4 py-2 text-sm font-semibold transition-colors ${
              onlySubs ? "bg-emerald-500 text-zinc-950" : "border border-zinc-700 bg-zinc-900 text-zinc-300 hover:border-zinc-500"
            }`}
          >
            Só assinaturas
          </button>
          <button
            type="button"
            onClick={startNew}
            className="shrink-0 rounded-lg bg-amber-400 px-4 py-2 text-sm font-semibold text-zinc-950 transition-colors hover:bg-amber-300"
          >
            + Nova conta
          </button>
        </div>

        {showForm && (
          <form onSubmit={submitForm} className="mt-6 rounded-2xl border border-zinc-800 bg-zinc-900 p-5 shadow">
            <h2 className="text-lg font-bold text-zinc-50">{editingId ? "Editar conta" : "Nova conta"}</h2>
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <div>
                <label className={labelCls} htmlFor="f-service">
                  Título (opcional)
                </label>
                <input
                  id="f-service"
                  className={inputCls}
                  value={form.service}
                  onChange={(e) => set("service", e.target.value)}
                  placeholder="Ex.: Netflix, Google Drive, Muse"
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
                    className="shrink-0 rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-200 transition-colors hover:border-zinc-500"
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
                  className="h-4 w-4 accent-amber-400"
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
                className="rounded-lg bg-amber-400 px-5 py-2 text-sm font-semibold text-zinc-950 transition-colors hover:bg-amber-300"
              >
                {editingId ? "Salvar alterações" : "Adicionar conta"}
              </button>
              <button
                type="button"
                onClick={cancelForm}
                className="rounded-lg border border-zinc-700 bg-transparent px-5 py-2 text-sm font-semibold text-zinc-200 transition-colors hover:border-zinc-500"
              >
                Cancelar
              </button>
            </div>
          </form>
        )}

        {filtered.length === 0 ? (
          <div className="mt-6 rounded-2xl border border-zinc-800 bg-zinc-900 p-8 text-center shadow">
            <p className="text-lg font-semibold text-zinc-50">
              {accounts.length === 0
                ? "Nenhuma conta cadastrada ainda."
                : tabList.length === 0
                  ? `Nenhuma conta em ${TABS.find((t) => t.id === activeTab)?.label}.`
                  : "Nada encontrado com esses filtros."}
            </p>
            <p className="mt-1 text-sm text-zinc-400">
              {accounts.length === 0
                ? "Clique em Nova conta para adicionar a primeira."
                : tabList.length === 0
                  ? "As contas aparecem aqui quando entram nesta categoria."
                  : "Tente outra busca ou limpe os filtros."}
            </p>
          </div>
        ) : (
          <div className="mt-6 space-y-3">
            {filtered.map((a) => {
              // Só as ações do fluxo travado aparecem: cada aba mostra as
              // suas — o resto nem existe na tela.
              const actions = tabActions(accountTab(a));
              return (
                <article
                  key={a.id}
                  className={`rounded-2xl border p-5 shadow ${
                    a.pinnedAt ? "border-amber-400/50 bg-zinc-900" : "border-zinc-800 bg-zinc-900"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h2 className="break-all text-lg font-bold text-zinc-50">{a.service.trim() || a.login}</h2>
                      {a.purpose && <p className="text-sm text-zinc-400">{a.purpose}</p>}
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      {a.category && (
                        <span className="rounded-full bg-zinc-800 px-2 py-1.5 text-xs sm:py-0.5 font-medium text-zinc-300">
                          {a.category}
                        </span>
                      )}
                      {a.isSubscription && (
                        <span className="rounded-full border border-emerald-400/20 bg-emerald-400/10 px-2 py-1.5 text-xs sm:py-0.5 font-medium text-emerald-300">
                          Assinatura
                        </span>
                      )}
                      {a.sold && (
                        <span className="rounded-full bg-emerald-500 px-2 py-1.5 text-xs sm:py-0.5 font-medium text-zinc-950">
                          Vendida
                        </span>
                      )}
                      {a.verified && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-amber-400 px-2 py-1.5 text-xs sm:py-0.5 font-medium text-zinc-950">
                          <svg viewBox="0 0 16 16" className="h-3 w-3" fill="none" aria-hidden="true">
                            <path d="M3 8.5 6.5 12 13 4.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                          </svg>
                          Verificado
                        </span>
                      )}
                      {a.mine && (
                        <span className="rounded-full bg-sky-400 px-2 py-1.5 text-xs sm:py-0.5 font-medium text-zinc-950">
                          Minha
                        </span>
                      )}
                      {a.pinnedAt !== undefined && (
                        <span className="rounded-full bg-amber-400 px-2 py-1.5 text-xs sm:py-0.5 font-medium text-zinc-950">
                          📌 Fixada no topo{ranks[a.id] ? ` · #${ranks[a.id]}` : ""}
                        </span>
                      )}
                      {tempMailUrl(a.login) && (
                        <a
                          href={tempMailUrl(a.login)}
                          target="_blank"
                          rel="noreferrer"
                          className="rounded-lg bg-amber-400 px-3 py-1.5 text-xs sm:py-1 font-semibold text-zinc-950 transition-colors hover:bg-amber-300"
                        >
                          Acessar e-mail
                        </a>
                      )}
                    </div>
                  </div>

                  <div className="mt-4 space-y-2 text-sm">
                    <div className="flex items-center justify-between gap-2">
                      <span className="shrink-0 text-zinc-400">Login</span>
                      <span className="flex min-w-0 items-center gap-2 break-all">
                        <span className="break-all font-medium">{a.login}</span>
                        <button
                          type="button"
                          onClick={() => copyText(`login-${a.id}`, a.login)}
                          className="rounded border border-zinc-700 px-2 py-1.5 text-xs sm:py-0.5 text-zinc-300 transition-colors hover:border-zinc-500"
                        >
                          {copiedKey === `login-${a.id}` ? "Copiado!" : "Copiar"}
                        </button>
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="shrink-0 text-zinc-400">Senha</span>
                      <span className="flex min-w-0 items-center gap-2 break-all">
                        <span className="font-medium">
                          {visiblePasswords[a.id] ? a.password : "••••••••"}
                        </span>
                        <button
                          type="button"
                          onClick={() => toggleVisible(a.id)}
                          className="rounded border border-zinc-700 px-2 py-1.5 text-xs sm:py-0.5 text-zinc-300 transition-colors hover:border-zinc-500"
                        >
                          {visiblePasswords[a.id] ? "Ocultar" : "Mostrar"}
                        </button>
                        <button
                          type="button"
                          onClick={() => copyText(`pass-${a.id}`, a.password)}
                          className="rounded border border-zinc-700 px-2 py-1.5 text-xs sm:py-0.5 text-zinc-300 transition-colors hover:border-zinc-500"
                        >
                          {copiedKey === `pass-${a.id}` ? "Copiado!" : "Copiar"}
                        </button>
                      </span>
                    </div>
                    {a.url && (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-zinc-400">Acesso</span>
                        <a
                          href={withProtocol(a.url)}
                          target="_blank"
                          rel="noreferrer"
                          className="rounded bg-amber-400 px-3 py-1.5 text-xs sm:py-1 font-semibold text-zinc-950 transition-colors hover:bg-amber-300"
                        >
                          Acessar
                        </a>
                      </div>
                    )}
                    {a.sold && (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-zinc-400">Vendida para</span>
                        <span className="break-all font-medium">{a.soldTo || "—"}</span>
                      </div>
                    )}
                    {a.isSubscription && (
                      <div className="rounded-lg border border-emerald-400/20 bg-emerald-400/10 p-3 text-sm break-words">
                        <p>
                          <span className="text-zinc-400">Plano: </span>
                          <span className="font-medium">{a.plan || "—"}</span>
                        </p>
                        <p>
                          <span className="text-zinc-400">Preço: </span>
                          <span className="font-medium">
                            {a.price ? brl(parseFloat(a.price.replace(",", ".")) || 0) : "—"}
                            {a.price ? (a.cycle === "yearly" ? " / ano" : " / mês") : ""}
                          </span>
                        </p>
                        <p>
                          <span className="text-zinc-400">Renovação: </span>
                          <span className="font-medium">{formatDate(a.renewal)}</span>
                        </p>
                      </div>
                    )}
                    {a.notes && <p className="break-words text-zinc-400">{a.notes}</p>}
                  </div>

                  <div className="mt-4 flex flex-wrap gap-2 border-t border-zinc-800 pt-4">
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
                          className="rounded-lg border border-zinc-700 px-3 py-1.5 text-sm text-zinc-200 transition-colors hover:border-zinc-500"
                        >
                          Cancelar
                        </button>
                      </>
                    ) : (
                      <>
                        {actions.includes("verify") && (
                          <button
                            type="button"
                            onClick={() => setVerified(a, true)}
                            className="rounded-lg border border-amber-400/60 px-3 py-1.5 text-sm font-semibold text-amber-300 transition-colors hover:border-amber-400"
                          >
                            Marcar como verificado
                          </button>
                        )}
                        {actions.includes("sell") && (
                          <button
                            type="button"
                            onClick={() => openSoldForm(a)}
                            className="rounded-lg border border-emerald-500/60 px-3 py-1.5 text-sm font-semibold text-emerald-300 transition-colors hover:border-emerald-400"
                          >
                            Marcar como vendida
                          </button>
                        )}
                        {actions.includes("take") && (
                          <button
                            type="button"
                            onClick={() => setMine(a, true)}
                            className="rounded-lg border border-sky-400/60 px-3 py-1.5 text-sm font-semibold text-sky-300 transition-colors hover:border-sky-400"
                          >
                            Marcar como minha
                          </button>
                        )}
                        {actions.includes("untake") && (
                          <button
                            type="button"
                            onClick={() => setMine(a, false)}
                            className="rounded-lg border border-zinc-700 px-3 py-1.5 text-sm font-semibold text-zinc-200 transition-colors hover:border-zinc-500"
                          >
                            Desmarcar como minha
                          </button>
                        )}
                        {actions.includes("editSale") && (
                          <button
                            type="button"
                            onClick={() => openSoldForm(a)}
                            className="rounded-lg border border-zinc-700 px-3 py-1.5 text-sm font-semibold text-zinc-200 transition-colors hover:border-zinc-500"
                          >
                            Alterar venda
                          </button>
                        )}
                        {actions.includes("unsell") && (
                          <button
                            type="button"
                            onClick={() => clearSold(a)}
                            className="rounded-lg border border-zinc-700 px-3 py-1.5 text-sm font-semibold text-zinc-200 transition-colors hover:border-zinc-500"
                          >
                            Desfazer venda
                          </button>
                        )}
                        {actions.includes("damage") && (
                          <button
                            type="button"
                            onClick={() => setDamaged(a, true)}
                            className="rounded-lg border border-red-500/60 px-3 py-1.5 text-sm font-semibold text-red-300 transition-colors hover:border-red-400"
                          >
                            Marcar como danificado
                          </button>
                        )}
                        {actions.includes("undamage") && (
                          <button
                            type="button"
                            onClick={() => setDamaged(a, false)}
                            className="rounded-lg border border-zinc-700 px-3 py-1.5 text-sm font-semibold text-zinc-200 transition-colors hover:border-zinc-500"
                          >
                            Restaurar
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => togglePin(a)}
                          className={`rounded-lg border px-3 py-1.5 text-sm font-semibold transition-colors ${
                            a.pinnedAt
                              ? "border-amber-400/60 text-amber-300 hover:border-amber-400"
                              : "border-zinc-700 text-zinc-200 hover:border-zinc-500"
                          }`}
                        >
                          {a.pinnedAt ? "Desafixar" : "📌 Fixar no topo"}
                        </button>
                        <button
                          type="button"
                          onClick={() => startEdit(a)}
                          className="rounded-lg border border-zinc-700 px-3 py-1.5 text-sm font-semibold text-zinc-200 transition-colors hover:border-zinc-500"
                        >
                          Editar
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(a.id)}
                          className="rounded-lg border border-red-500/40 px-3 py-1.5 text-sm font-semibold text-red-400 transition-colors hover:border-red-400/70"
                        >
                          Excluir
                        </button>
                        <button
                          type="button"
                          onClick={() => copyText(`msg-${a.id}`, transferMessage(a))}
                          className="rounded-lg border border-emerald-500/60 px-3 py-1.5 text-sm font-semibold text-emerald-300 transition-colors hover:border-emerald-400"
                        >
                          {copiedKey === `msg-${a.id}` ? "Copiado!" : "📋 Copiar mensagem"}
                        </button>
                      </>
                    )}
                  </div>
                  {soldFormId === a.id && (
                    <div className="mt-3 rounded-xl border border-emerald-400/20 bg-emerald-400/10 p-3">
                      <label className={labelCls} htmlFor={`soldto-${a.id}`}>
                        WhatsApp de quem comprou
                      </label>
                      <input
                        id={`soldto-${a.id}`}
                        className={inputCls}
                        value={soldToInput}
                        onChange={(e) => setSoldToInput(e.target.value)}
                        placeholder="Ex.: 77 98118-4371"
                        inputMode="tel"
                      />
                      <div className="mt-2 flex gap-2">
                        <button
                          type="button"
                          onClick={() => saveSold(a)}
                          className="rounded-lg bg-emerald-500 px-3 py-1.5 text-sm font-semibold text-zinc-950 transition-colors hover:bg-emerald-400"
                        >
                          Salvar venda
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setSoldFormId(null);
                            setSoldToInput("");
                          }}
                          className="rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-1.5 text-sm text-zinc-200 transition-colors hover:border-zinc-500"
                        >
                          Cancelar
                        </button>
                      </div>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}

        <div className="mt-6 rounded-2xl border border-zinc-800 bg-zinc-900 p-5 shadow">
          <h2 className="text-base font-bold text-zinc-50">Backup do cofre</h2>
          <p className="mt-1 text-sm text-zinc-400">
            O backup é o cofre criptografado — só abre com a senha mestra. Guarde o arquivo em
            um lugar seguro para não perder suas contas se trocar de aparelho ou limpar o
            navegador.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={exportBackup}
              className="rounded-lg bg-amber-400 px-4 py-2 text-sm font-semibold text-zinc-950 transition-colors hover:bg-amber-300"
            >
              Exportar backup
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current && fileInputRef.current.click()}
              className="rounded-lg border border-zinc-700 px-4 py-2 text-sm font-semibold text-zinc-200 transition-colors hover:border-zinc-500"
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
          {importError && <p className="mt-2 text-sm font-semibold text-red-400">{importError}</p>}
          {importCandidate && (
            <div className="mt-3 rounded-xl border border-amber-400/20 bg-amber-400/10 p-4 text-sm text-zinc-200">
              <p className="font-semibold">Importar este backup?</p>
              <p className="mt-1 text-zinc-400">
                O cofre atual deste navegador será substituído pelo backup. Para abri-lo você
                vai precisar da senha mestra dele.
              </p>
              <div className="mt-3 flex gap-2">
                <button
                  type="button"
                  onClick={confirmImport}
                  className="rounded-lg bg-amber-400 px-4 py-2 text-sm font-semibold text-zinc-950 transition-colors hover:bg-amber-300"
                >
                  Sim, importar
                </button>
                <button
                  type="button"
                  onClick={cancelImport}
                  className="rounded-lg border border-zinc-700 px-4 py-2 text-sm font-semibold text-zinc-200 transition-colors hover:border-zinc-500"
                >
                  Cancelar
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="mt-6 rounded-2xl border border-zinc-800 bg-zinc-900 p-5 shadow">
          <h2 className="text-base font-bold text-zinc-50">Trocar senha mestra</h2>
          <p className="mt-1 text-sm text-zinc-400">
            A senha nova passa a valer na hora. Anote-a em um lugar seguro — sem ela ninguém
            abre o cofre, nem mesmo com o backup.
          </p>
          <form onSubmit={handleChangePassword} className="mt-3 space-y-3">
            <input
              type="password"
              value={newMasterPass}
              onChange={(e) => setNewMasterPass(e.target.value)}
              placeholder="Senha nova (mínimo 8 caracteres)"
              autoComplete="new-password"
              className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-base text-zinc-100 sm:text-sm outline-none placeholder:text-zinc-500 focus:border-amber-400 focus:ring-1 focus:ring-amber-400"
            />
            <input
              type="password"
              value={newMasterConfirm}
              onChange={(e) => setNewMasterConfirm(e.target.value)}
              placeholder="Repita a senha nova"
              autoComplete="new-password"
              className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-base text-zinc-100 sm:text-sm outline-none placeholder:text-zinc-500 focus:border-amber-400 focus:ring-1 focus:ring-amber-400"
            />
            <button
              type="submit"
              disabled={changingPass}
              className="rounded-lg bg-amber-400 px-4 py-2 text-sm font-semibold text-zinc-950 transition-colors hover:bg-amber-300 disabled:opacity-50"
            >
              {changingPass ? "Trocando..." : "Trocar senha"}
            </button>
          </form>
          {changePassError && <p className="mt-2 text-sm font-semibold text-red-400">{changePassError}</p>}
          {changePassMsg && <p className="mt-2 text-sm font-semibold text-emerald-400">{changePassMsg}</p>}
        </div>

        <p className="mt-8 text-center text-xs text-zinc-500">
          Cofre protegido por senha mestra. O cofre criptografado fica na nuvem e é o mesmo em
          qualquer navegador com a mesma senha. O cofre bloqueia sozinho após 5 minutos sem uso.
        </p>
      </main>
    </div>
  );
}
