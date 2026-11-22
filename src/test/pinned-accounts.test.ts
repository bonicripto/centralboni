import { describe, expect, it } from "vitest";

import { pinnedRanks, sortAccounts } from "@/App";

function acc(id: string, pinnedAt?: number) {
  return {
    id,
    service: "",
    login: "a@b.c",
    password: "x",
    url: "",
    purpose: "",
    category: "",
    notes: "",
    isSubscription: false,
    plan: "",
    price: "",
    cycle: "monthly" as const,
    renewal: "",
    createdAt: 1,
    ...(pinnedAt !== undefined ? { pinnedAt } : {}),
  };
}

// Fixar no topo: a primeira fixada fica no topo, a segunda em segundo lugar,
// e assim por diante; as demais mantêm a ordem.
describe("fixar contas no topo", () => {
  it("fixadas primeiro, na ordem da fixação", () => {
    const list = [acc("a"), acc("b", 200), acc("c", 100), acc("d")];
    expect(sortAccounts(list).map((a) => a.id)).toEqual(["c", "b", "a", "d"]);
  });

  it("sem fixadas, mantém a ordem atual", () => {
    const list = [acc("a"), acc("b"), acc("c")];
    expect(sortAccounts(list).map((a) => a.id)).toEqual(["a", "b", "c"]);
  });

  it("não altera a lista original", () => {
    const list = [acc("a"), acc("b", 5)];
    sortAccounts(list);
    expect(list.map((a) => a.id)).toEqual(["a", "b"]);
  });

  it("ranks: 1 para a primeira fixada, 2 para a segunda", () => {
    const list = [acc("a"), acc("b", 200), acc("c", 100)];
    expect(pinnedRanks(list)).toEqual({ c: 1, b: 2 });
  });

  it("contas não fixadas não têm rank", () => {
    const list = [acc("a"), acc("b", 5)];
    expect(pinnedRanks(list)).toEqual({ b: 1 });
  });
});
