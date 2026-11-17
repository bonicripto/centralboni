export const CATEGORIAS = ["Streaming", "Financeiro", "Trabalho", "Redes sociais", "Jogos", "Utilidades", "Outros"] as const;
export type Ciclo = "mensal" | "trimestral" | "semestral" | "anual";
export const MESES_POR_CICLO: Record<Ciclo, number> = { mensal: 1, trimestral: 3, semestral: 6, anual: 12 };

export interface Conta {
  id: string;
  servico: string;
  login: string;
  senha: string;
  link: string;
  descricao: string;
  categoria: string;
  observacoes: string;
  assinatura: boolean;
  plano: string;
  preco: number;
  ciclo: Ciclo;
  renovacao: string;
}

export function custoMensal(c: Pick<Conta, "assinatura" | "preco" | "ciclo">): number {
  if (!c.assinatura || !c.preco) return 0;
  return c.preco / MESES_POR_CICLO[c.ciclo];
}

export function custoMensalTotal(contas: Conta[]): number {
  return contas.reduce((s, c) => s + custoMensal(c), 0);
}

export function filtrarContas(contas: Conta[], busca: string, categoria: string, soAssinaturas: boolean) {
  const q = busca.trim().toLowerCase();
  return contas.filter(
    (c) =>
      (!q || [c.servico, c.login, c.descricao].some((v) => v.toLowerCase().includes(q))) &&
      (!categoria || c.categoria === categoria) &&
      (!soAssinaturas || c.assinatura),
  );
}
