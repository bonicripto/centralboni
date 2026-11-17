import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { CATEGORIAS, MESES_POR_CICLO, custoMensal, custoMensalTotal, filtrarContas, type Ciclo, type Conta } from "@/lib/contas";

export const Route = createFileRoute("/nova-pagina")({
  head: () => ({
    meta: [
      { title: "Minhas Contas — Central de Contas" },
      { name: "description", content: "Organize seus logins e assinaturas, salvos só no seu navegador." },
      { property: "og:title", content: "Minhas Contas — Central de Contas" },
      { property: "og:description", content: "Organize seus logins e assinaturas, salvos só no seu navegador." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: MinhasContas,
});

const CHAVE = "minhas-contas-v1";
const brl = (n: number) => n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const vazia = (): Omit<Conta, "id"> => ({
  servico: "", login: "", senha: "", link: "", descricao: "", categoria: "Outros", observacoes: "",
  assinatura: false, plano: "", preco: 0, ciclo: "mensal", renovacao: "",
});
const inp = "w-full rounded-lg border border-input bg-card px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-ring";
const btn = "rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-medium hover:bg-muted transition-colors";
const btnPri = "rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:opacity-90 transition-opacity";

function MinhasContas() {
  const [contas, setContas] = useState<Conta[]>([]);
  const [carregado, setCarregado] = useState(false);
  const [busca, setBusca] = useState("");
  const [cat, setCat] = useState("");
  const [soAss, setSoAss] = useState(false);
  const [editando, setEditando] = useState<Conta | Omit<Conta, "id"> | null>(null);

  useEffect(() => {
    try { setContas(JSON.parse(localStorage.getItem(CHAVE) || "[]")); } catch { /* vazio */ }
    setCarregado(true);
  }, []);
  useEffect(() => { if (carregado) localStorage.setItem(CHAVE, JSON.stringify(contas)); }, [contas, carregado]);

  const lista = useMemo(() => filtrarContas(contas, busca, cat, soAss), [contas, busca, cat, soAss]);
  const nAss = contas.filter((c) => c.assinatura).length;

  function salvar(c: Conta | Omit<Conta, "id">) {
    if ("id" in c) setContas((cs) => cs.map((x) => (x.id === c.id ? c : x)));
    else setContas((cs) => [{ ...c, id: crypto.randomUUID() }, ...cs]);
    setEditando(null);
  }

  return (
    <div className="min-h-screen bg-background font-sans text-foreground">
      <header className="bg-primary text-primary-foreground">
        <div className="mx-auto max-w-5xl px-4 py-8">
          <p className="text-xs uppercase tracking-[0.2em] opacity-70">Central de Contas</p>
          <h1 className="font-display text-4xl sm:text-5xl">Minhas Contas</h1>
          <div className="mt-6 grid grid-cols-3 gap-3">
            <Stat rotulo="Custo mensal estimado" valor={brl(custoMensalTotal(contas))} destaque />
            <Stat rotulo="Contas" valor={String(contas.length)} />
            <Stat rotulo="Assinaturas" valor={String(nAss)} />
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4 py-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <input className={inp} placeholder="Buscar por serviço, e-mail ou descrição…" value={busca} onChange={(e) => setBusca(e.target.value)} />
          <select className={`${inp} sm:w-48`} value={cat} onChange={(e) => setCat(e.target.value)}>
            <option value="">Todas as categorias</option>
            {CATEGORIAS.map((c) => <option key={c}>{c}</option>)}
          </select>
          <label className="flex shrink-0 items-center gap-2 text-sm">
            <input type="checkbox" checked={soAss} onChange={(e) => setSoAss(e.target.checked)} className="accent-primary" /> Só assinaturas
          </label>
          <button className={`${btnPri} shrink-0`} onClick={() => setEditando(vazia())}>+ Adicionar conta</button>
        </div>

        {lista.length === 0 ? (
          <div className="mt-12 rounded-2xl border border-dashed border-border p-10 text-center text-muted-foreground">
            {contas.length === 0 ? "Nenhuma conta cadastrada ainda. Clique em “Adicionar conta” para começar." : "Nenhuma conta encontrada com esses filtros."}
          </div>
        ) : (
          <ul className="mt-6 grid gap-4 md:grid-cols-2">
            {lista.map((c) => (
              <CartaoConta key={c.id} c={c} onEditar={() => setEditando(c)} onExcluir={() => setContas((cs) => cs.filter((x) => x.id !== c.id))} />
            ))}
          </ul>
        )}
      </main>

      {editando && <Formulario inicial={editando} onCancelar={() => setEditando(null)} onSalvar={salvar} />}
    </div>
  );
}

function Stat({ rotulo, valor, destaque }: { rotulo: string; valor: string; destaque?: boolean }) {
  return (
    <div className={`rounded-xl p-3 ${destaque ? "bg-accent text-accent-foreground" : "bg-primary-foreground/10"}`}>
      <p className="text-[11px] opacity-80 sm:text-xs">{rotulo}</p>
      <p className="font-display text-xl sm:text-2xl">{valor}</p>
    </div>
  );
}

function CartaoConta({ c, onEditar, onExcluir }: { c: Conta; onEditar: () => void; onExcluir: () => void }) {
  const [ver, setVer] = useState(false);
  const [copiado, setCopiado] = useState(false);
  const [confirmar, setConfirmar] = useState(false);
  const href = c.link && !/^https?:\/\//i.test(c.link) ? `https://${c.link}` : c.link;

  return (
    <li className="rounded-2xl border border-border bg-card p-4 shadow-sm">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="truncate font-display text-xl">{c.servico}</h2>
          <p className="truncate text-sm text-muted-foreground">{c.login}</p>
        </div>
        <span className="shrink-0 rounded-full bg-secondary px-2 py-0.5 text-xs">{c.categoria}</span>
      </div>
      {c.descricao && <p className="mt-2 text-sm">{c.descricao}</p>}
      {c.senha && (
        <div className="mt-3 flex items-center gap-2">
          <code className="flex-1 truncate rounded-md bg-muted px-2 py-1 text-sm">{ver ? c.senha : "••••••••"}</code>
          <button className={btn} onClick={() => setVer(!ver)}>{ver ? "Ocultar" : "Mostrar"}</button>
          <button className={btn} onClick={async () => { await navigator.clipboard.writeText(c.senha); setCopiado(true); setTimeout(() => setCopiado(false), 1500); }}>
            {copiado ? "Copiado!" : "Copiar"}
          </button>
        </div>
      )}
      {c.assinatura && (
        <div className="mt-3 rounded-lg bg-accent/30 px-3 py-2 text-sm">
          <strong>{c.plano || "Assinatura"}</strong> · {brl(c.preco)} / {c.ciclo}
          {c.ciclo !== "mensal" && <span className="text-muted-foreground"> (≈ {brl(custoMensal(c))}/mês)</span>}
          {c.renovacao && <div className="text-xs text-muted-foreground">Renova em {new Date(c.renovacao + "T00:00").toLocaleDateString("pt-BR")}</div>}
        </div>
      )}
      {c.observacoes && <p className="mt-2 whitespace-pre-wrap text-xs text-muted-foreground">{c.observacoes}</p>}
      <div className="mt-4 flex flex-wrap gap-2">
        {href && <a className={btn} href={href} target="_blank" rel="noopener noreferrer">Acessar ↗</a>}
        <button className={btn} onClick={onEditar}>Editar</button>
        {confirmar ? (
          <>
            <button className="rounded-lg bg-destructive px-3 py-1.5 text-xs font-semibold text-destructive-foreground" onClick={onExcluir}>Confirmar exclusão</button>
            <button className={btn} onClick={() => setConfirmar(false)}>Cancelar</button>
          </>
        ) : (
          <button className={`${btn} text-destructive`} onClick={() => setConfirmar(true)}>Excluir</button>
        )}
      </div>
    </li>
  );
}

function Formulario({ inicial, onCancelar, onSalvar }: { inicial: Conta | Omit<Conta, "id">; onCancelar: () => void; onSalvar: (c: Conta | Omit<Conta, "id">) => void }) {
  const [f, setF] = useState(inicial);
  const [ver, setVer] = useState(false);
  const set = <K extends keyof Conta>(k: K, v: Conta[K]) => setF((x) => ({ ...x, [k]: v }));

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-foreground/40 sm:items-center" onClick={onCancelar}>
      <form
        className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-card p-5 sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => { e.preventDefault(); onSalvar(f); }}
      >
        <h2 className="font-display text-2xl">{"id" in f ? "Editar conta" : "Nova conta"}</h2>
        <div className="mt-4 grid gap-3">
          <Campo r="Serviço *"><input required className={inp} value={f.servico} onChange={(e) => set("servico", e.target.value)} /></Campo>
          <Campo r="E-mail / login"><input className={inp} value={f.login} onChange={(e) => set("login", e.target.value)} /></Campo>
          <Campo r="Senha">
            <div className="flex gap-2">
              <input type={ver ? "text" : "password"} className={inp} value={f.senha} onChange={(e) => set("senha", e.target.value)} />
              <button type="button" className={btn} onClick={() => setVer(!ver)}>{ver ? "Ocultar" : "Mostrar"}</button>
            </div>
          </Campo>
          <Campo r="Link de acesso"><input className={inp} placeholder="https://" value={f.link} onChange={(e) => set("link", e.target.value)} /></Campo>
          <Campo r="Para que serve"><input className={inp} value={f.descricao} onChange={(e) => set("descricao", e.target.value)} /></Campo>
          <Campo r="Categoria">
            <select className={inp} value={f.categoria} onChange={(e) => set("categoria", e.target.value)}>
              {CATEGORIAS.map((c) => <option key={c}>{c}</option>)}
            </select>
          </Campo>
          <Campo r="Observações"><textarea rows={2} className={inp} value={f.observacoes} onChange={(e) => set("observacoes", e.target.value)} /></Campo>
          <label className="flex items-center gap-2 text-sm font-medium">
            <input type="checkbox" className="accent-primary" checked={f.assinatura} onChange={(e) => set("assinatura", e.target.checked)} /> É uma assinatura paga
          </label>
          {f.assinatura && (
            <div className="grid grid-cols-2 gap-3 rounded-xl bg-muted p-3">
              <Campo r="Plano"><input className={inp} value={f.plano} onChange={(e) => set("plano", e.target.value)} /></Campo>
              <Campo r="Preço (R$)"><input type="number" min="0" step="0.01" className={inp} value={f.preco || ""} onChange={(e) => set("preco", Number(e.target.value))} /></Campo>
              <Campo r="Ciclo">
                <select className={inp} value={f.ciclo} onChange={(e) => set("ciclo", e.target.value as Ciclo)}>
                  {Object.keys(MESES_POR_CICLO).map((c) => <option key={c} value={c}>{c[0].toUpperCase() + c.slice(1)}</option>)}
                </select>
              </Campo>
              <Campo r="Renovação"><input type="date" className={inp} value={f.renovacao} onChange={(e) => set("renovacao", e.target.value)} /></Campo>
            </div>
          )}
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" className={btn} onClick={onCancelar}>Cancelar</button>
          <button className={btnPri}>Salvar</button>
        </div>
      </form>
    </div>
  );
}

function Campo({ r, children }: { r: string; children: React.ReactNode }) {
  return <label className="grid gap-1 text-xs font-medium text-muted-foreground">{r}{children}</label>;
}
