import { describe, expect, it } from "vitest";

import {
  accountTab,
  damageAccount,
  pinnedRanks,
  sellAccount,
  sortAccounts,
  tabActions,
  takeAccount,
  TABS,
  transferMessage,
  undamageAccount,
  unsellAccount,
  untakeAccount,
  visibleAccounts,
} from "@/App";

function acc(
  id: string,
  flags: {
    sold?: boolean;
    verified?: boolean;
    mine?: boolean;
    damaged?: boolean;
    pinnedAt?: number;
    login?: string;
  } = {},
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

// As seis abas: as cinco categorias, cada conta em uma só, mais a visão
// "Todas" com tudo junto.
describe("abas de categorias", () => {
  it("existem as seis abas, nesta ordem", () => {
    expect(TABS.map((t) => t.id)).toEqual([
      "todas",
      "vendidas",
      "minhas",
      "criadas",
      "verificadas",
      "danificados",
    ]);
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

  it("danificado vence tudo: vai para Danificados venha de onde vier", () => {
    expect(accountTab(acc("a", { damaged: true }))).toBe("danificados");
    expect(accountTab(acc("a", { damaged: true, verified: true }))).toBe("danificados");
    expect(accountTab(acc("a", { damaged: true, sold: true, verified: true }))).toBe(
      "danificados",
    );
    expect(accountTab(acc("a", { damaged: true, mine: true, verified: true }))).toBe(
      "danificados",
    );
  });
});

// Fluxo travado: só as ações da aba aparecem no cartão — o resto nem
// existe na tela. Em Criadas dá para verificar, vender e pegar para si
// (os dois atalhos verificam junto); em Verificadas só pegar e vender.
describe("ações permitidas por aba", () => {
  it("Criadas: verificar, vender, pegar para mim e marcar como danificado", () => {
    expect(tabActions("criadas")).toEqual(["verify", "sell", "take", "damage"]);
  });

  it("Verificadas: pegar para mim, vender e marcar como danificado", () => {
    expect(tabActions("verificadas")).toEqual(["take", "sell", "damage"]);
  });

  it("Minhas: desmarcar como minha e marcar como danificado", () => {
    expect(tabActions("minhas")).toEqual(["untake", "damage"]);
  });

  it("Vendidas: desfazer venda, alterar venda e marcar como danificado", () => {
    expect(tabActions("vendidas")).toEqual(["unsell", "editSale", "damage"]);
  });

  it("Danificados: só restaurar", () => {
    expect(tabActions("danificados")).toEqual(["undamage"]);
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

  it("marcar como danificado vai para Danificados e preserva os marcadores", () => {
    const damaged = damageAccount(acc("a", { sold: true, verified: true, soldTo: "x" }));
    expect(damaged.damaged).toBe(true);
    expect(damaged.sold).toBe(true);
    expect(damaged.verified).toBe(true);
    expect(accountTab(damaged)).toBe("danificados");
  });

  it("desfazer danificado volta para a aba de onde a conta veio", () => {
    const damaged = damageAccount(acc("a", { sold: true, verified: true, soldTo: "x" }));
    const back = undamageAccount(damaged);
    expect(back.damaged).toBeUndefined();
    expect(accountTab(back)).toBe("vendidas");
  });

  it("desfazer danificado de conta minha volta para Minhas", () => {
    const damaged = damageAccount(acc("a", { mine: true, verified: true }));
    expect(accountTab(undamageAccount(damaged))).toBe("minhas");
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
// categoria — cada conta continua pertencendo a uma só das cinco.
describe("aba Todas", () => {
  const all = [
    acc("nova"),
    acc("verif", { verified: true }),
    acc("vend", { sold: true }),
    acc("minha", { mine: true }),
    acc("danif", { damaged: true, verified: true }),
  ];

  it("mostra todas as contas, de todas as categorias", () => {
    expect(visibleAccounts("todas", all).map((a) => a.id)).toEqual([
      "nova",
      "verif",
      "vend",
      "minha",
      "danif",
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

// Aba "Danificados": recebe conta de qualquer estágio; em "Todas" a conta
// danificada aparece junto com as outras, sem sair da sua categoria.
describe("aba Danificados", () => {
  it("filtra só as danificadas", () => {
    const all = [
      acc("a"),
      acc("b", { verified: true, damaged: true }),
      acc("c", { sold: true }),
      acc("d", { mine: true, damaged: true }),
    ];
    expect(visibleAccounts("danificados", all).map((a) => a.id)).toEqual(["b", "d"]);
  });

  it("em Todas, a danificada aparece junto com as outras", () => {
    const all = [acc("a"), acc("b", { damaged: true })];
    expect(visibleAccounts("todas", all).map((a) => a.id)).toEqual(["a", "b"]);
  });
});

// Mensagem padrão de transferência: o botão "Copiar mensagem" copia este
// texto, pronto para colar no chat de quem comprou a conta — só o e-mail
// (login) e o link da caixa de entrada variam.
describe("mensagem de transferência", () => {
  it("monta o modelo exato do Vítor com o e-mail e o link da conta", () => {
    expect(transferMessage(acc("a", { login: "conta123@tuan89.site" }))).toBe(
      [
        "*1- Entre na* http://muse.ai",
        "",
        "*2- Seu email pra acessar a Muse:*",
        "conta123@tuan89.site",
        "",
        "*3- Quando pedir o código de 6 dígitos você vai entrar em* https://tuan89.site/?email=conta123%40tuan89.site",
        "",
        "*4- Copiar o código gerado e colar na página da Muse*",
        "",
        "*5- Seja Feliz!*",
      ].join("\n"),
    );
  });

  it("também gera o link para e-mail @shoptoolgiare.com", () => {
    const msg = transferMessage(acc("a", { login: "conta9@shoptoolgiare.com" }));
    expect(msg).toContain("conta9@shoptoolgiare.com");
    expect(msg).toContain("https://tuan89.site/?email=conta9%40shoptoolgiare.com");
  });

  it("conta sem caixa tuan89/shoptoolgiare sai sem o link no passo 3", () => {
    const msg = transferMessage(acc("a", { login: "alguem@gmail.com" }));
    expect(msg).toContain("alguem@gmail.com");
    expect(msg).not.toContain("tuan89.site");
    expect(msg).toContain("*3- Quando pedir o código de 6 dígitos você vai entrar em*");
  });
});
