import { useEffect, useMemo, useState, type FormEvent } from "react";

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

const STORAGE_KEY = "minhas-contas-v1";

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

function loadAccounts(): Account[] {
  try {
    if (typeof window === "undefined") return []; const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as Account[]) : [];
  } catch {
    return [];
  }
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

export default function App() {
  const [accounts, setAccounts] = useState<Account[]>([]);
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

  useEffect(() => {
    document.title = "Minhas Contas"; }, []); useEffect(() => { setAccounts(loadAccounts());
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(accounts));
    } catch {
      // armazenamento indisponível; segue sem salvar
    }
  }, [accounts]);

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

  return (
    <div className="min-h-screen bg-slate-100 text-slate-900">
      <header className="bg-slate-900 text-white">
        <div className="mx-auto max-w-5xl px-4 py-8">
          <h1 className="text-3xl font-bold">Minhas Contas</h1>
          <p className="mt-1 text-slate-300">Seus logins e assinaturas em um só lugar.</p>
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

        <p className="mt-8 text-center text-xs text-slate-500">
          Os dados ficam salvos neste navegador.
        </p>
      </main>
    </div>
  );
}
