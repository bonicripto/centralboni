import App from "../App";
import { createFileRoute } from "@tanstack/react-router";

// The home route ships no og:image, so serve-time hosting can inject the
// project's social preview (explicit og:image or latest screenshot).
export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Central Boni | Cofre de contas" },
      { name: "description", content: "Organize suas contas e assinaturas no cofre Central Boni." },
      { property: "og:title", content: "Central Boni | Cofre de contas" },
      { property: "og:description", content: "Organize suas contas e assinaturas no cofre Central Boni." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Index,
});

function Index() {
  return <App />;
}
