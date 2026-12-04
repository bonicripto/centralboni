// Build estático p/ GitHub Pages (migração fora da Lovable, 2026-12-04):
// o app é uma rota única sem server functions — TanStack Start em modo SPA
// gera só HTML + JS estáticos, sem servidor Nitro/Cloudflare.
// GitHub Pages serve o site em /centralboni/ — sem o base os assets saem
// como /assets/... e dão 404; o router usa o mesmo basepath.
// (A config anterior usava @lovable.dev/vite-tanstack-config, que força o
// alvo Nitro/Cloudflare; ela não é mais usada.)
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import tsconfigPaths from "vite-tsconfig-paths";

export default defineConfig({
  base: "/centralboni/",
  plugins: [
    tailwindcss(),
    tsconfigPaths(),
    tanstackStart({
      spa: { enabled: true },
      router: { basepath: "/centralboni" },
    }),
    react(),
  ],
});
