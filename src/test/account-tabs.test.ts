import { describe, expect, it } from "vitest";

import {
  accountTab,
  pinnedRanks,
  sellAccount,
  sortAccounts,
  tabActions,
  takeAccount,
  TABS,
  unsellAccount,
  untakeAccount,
  visibleAccounts,
} from "@/App";

function acc(
  id: string,
  flags: { sold?: boolean; verified?: boolean; mine?: boolean; pinnedAt?: number } = {},
) {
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
    ...flags,
  };
}

// As cinco abas: as quatro categorias, cada conta em uma só, mais a visão
// "Todas" com tudo junto.
describe("abas de categorias", () => {
  it("existem as cinco abas, nesta ordem", () => {
    expect(TABS.map((t) => t.id)).toEqual(["todas", "vendidas", "minhas", "criadas", "verificadas"]);
  });

  it("conta nova, sem marcador, cai em Criadas", () => {
    expect(accountTab(acc("a"))).toBe("criadas");
  });

  it("verificada vai para Verificadas", () => {
    expect(accountTab(acc("a", { verified: true }))).toBe("verificadas");
  });

  it("vendida vai para Vendidas", () => {
    expect(accountTab(acc("a", { sold: true }))).toBe("vendidas");
  });

  it("minha vai para Minhas", () => {
    expect(accountTab(acc("a", { mine: true }))).toBe("minhas");
  });

  it("vendida vence verificada", () => {
    expect(accountTab(acc("a", { sold: true, verified: true }))).toBe("vendidas");
  });

  it("minha vence vendida: marcada como minha, não vai para Vendidas", () => {
    expect(accountTab(acc("a", { mine: true, sold: true }))).toBe("minhas");
  });

  it("minha vence verificada", () => {
    expect(accountTab(acc("a", { mine: true, verified: true }))).toBe("minhas");
  });
});

// Fluxo travado: só as ações da aba aparecem no cartão — o resto nem
// existe na tela. Em Criadas dá para verificar, vender e pegar para si
// (os dois atalhos verificam junto); em Verificadas só pegar e vender.
describe("ações permitidas por aba", () => {
  it("Criadas: verificar, vender e pegar para mim", () => {
    expect(tabActions("criadas")).toEqual(["verify", "sell", "take"]);
  });

  it("Verificadas: só pegar para mim e vender", () => {
    expect(tabActions("verificadas")).toEqual(["take", "sell"]);
  });

  it("Minhas: só desmarcar como minha", () => {
    expect(tabActions("minhas")).toEqual(["untake"]);
  });

  it("Vendidas: só desfazer venda e alterar venda", () => {
    expect(tabActions("vendidas")).toEqual(["unsell", "editSale"]);
  });
});

// Transições: vender e pegar para si verificam junto; voltar desfaz só a
// última decisão e a verificação continua.
describe("transições com selo de verificada", () => {
  it("vender direto de Criadas verifica junto", () => {
    const sold = sellAccount(acc("a"), "77 99999-0000");
    expect(sold.sold).toBe(true);
    expect(sold.verified).toBe(true);
    expect(sold.soldTo).toBe("77 99999-0000");
    expect(accountTab(sold)).toBe("vendidas");
  });

  it("vender tira a conta de Minhas", () => {
    const sold = sellAccount(acc("a", { mine: true, verified: true }), "77 99999-0000");
    expect(sold.mine).toBeUndefined();
    expect(accountTab(sold)).toBe("vendidas");
  });

  it("pegar para mim direto de Criadas verifica junto", () => {
    const mine = takeAccount(acc("a"));
    expect(mine.mine).toBe(true);
    expect(mine.verified).toBe(true);
    expect(accountTab(mine)).toBe("minhas");
  });

  it("pegar para mim desfaz a venda", () => {
    const mine = takeAccount(acc("a", { sold: true, verified: true, soldTo: "x" }));
    expect(mine.sold).toBe(false);
    expect(accountTab(mine)).toBe("minhas");
  });

  it("desmarcar como minha volta para Verificadas", () => {
    const back = untakeAccount(acc("a", { mine: true, verified: true }));
    expect(back.mine).toBeUndefined();
    expect(back.verified).toBe(true);
    expect(accountTab(back)).toBe("verificadas");
  });

  it("desfazer venda volta para Verificadas", () => {
    const back = unsellAccount(acc("a", { sold: true, verified: true, soldTo: "x" }));
    expect(back.sold).toBe(false);
    expect(back.verified).toBe(true);
    expect(accountTab(back)).toBe("verificadas");
  });
});
describe("fixar por aba", () => {
  it("fixadas da aba ativa ficam no topo da aba", () => {
    const all = [
      acc("a"),
      acc("b", { verified: true, pinnedAt: 100 }),
      acc("c", { verified: true }),
    ];
    const tab = all.filter((a) => accountTab(a) === "verificadas");
    expect(sortAccounts(tab).map((a) => a.id)).toEqual(["b", "c"]);
  });

  it("ranks contam só dentro da aba", () => {
    const all = [
      acc("x", { sold: true, pinnedAt: 50 }),
      acc("b", { verified: true, pinnedAt: 100 }),
      acc("c", { verified: true, pinnedAt: 200 }),
    ];
    const tab = all.filter((a) => accountTab(a) === "verificadas");
    expect(pinnedRanks(tab)).toEqual({ b: 1, c: 2 });
  });
});

// Aba "Todas": visão com todas as contas juntas, sem tirar nenhuma da sua
// categoria — cada conta continua pertencendo a uma só das quatro.
describe("aba Todas", () => {
  const all = [
    acc("nova"),
    acc("verif", { verified: true }),
    acc("vend", { sold: true }),
    acc("minha", { mine: true }),
  ];

  it("mostra todas as contas, de todas as categorias", () => {
    expect(visibleAccounts("todas", all).map((a) => a.id)).toEqual([
      "nova",
      "verif",
      "vend",
      "minha",
    ]);
  });

  it("nenhuma conta pertence a 'Todas' como categoria", () => {
    all.forEach((a) => {
      expect(accountTab(a)).not.toBe("todas");
    });
  });

  it("as outras abas continuam filtrando pela categoria", () => {
    expect(visibleAccounts("verificadas", all).map((a) => a.id)).toEqual(["verif"]);
    expect(visibleAccounts("vendidas", all).map((a) => a.id)).toEqual(["vend"]);
    expect(visibleAccounts("minhas", all).map((a) => a.id)).toEqual(["minha"]);
    expect(visibleAccounts("criadas", all).map((a) => a.id)).toEqual(["nova"]);
  });

  it("em Todas, as fixadas de categorias diferentes sobem juntas", () => {
    const pinned = [
      acc("a"),
      acc("b", { verified: true, pinnedAt: 100 }),
      acc("c", { sold: true, pinnedAt: 50 }),
      acc("d", { mine: true }),
    ];
    expect(sortAccounts(visibleAccounts("todas", pinned)).map((a) => a.id)).toEqual([
      "c",
      "b",
      "a",
      "d",
    ]);
  });
});
