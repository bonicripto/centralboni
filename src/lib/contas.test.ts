import { describe, it, expect } from "vitest";
import { custoMensal } from "./contas";
describe("custoMensal", () => {
  it("anual dividido por 12", () => expect(custoMensal({ assinatura: true, preco: 120, ciclo: "anual" })).toBe(10));
  it("trimestral dividido por 3", () => expect(custoMensal({ assinatura: true, preco: 30, ciclo: "trimestral" })).toBe(10));
  it("semestral dividido por 6", () => expect(custoMensal({ assinatura: true, preco: 60, ciclo: "semestral" })).toBe(10));
  it("não assinatura não conta", () => expect(custoMensal({ assinatura: false, preco: 50, ciclo: "mensal" })).toBe(0));
});
