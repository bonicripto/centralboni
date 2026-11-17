import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/nova-pagina")({
  head: () => ({
    meta: [
      { title: "Nova Página" },
      { name: "description", content: "Nova página em branco." },
      { property: "og:title", content: "Nova Página" },
      { property: "og:description", content: "Nova página em branco." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: NovaPagina,
});

function NovaPagina() {
  return <div className="min-h-screen bg-background" />;
}
