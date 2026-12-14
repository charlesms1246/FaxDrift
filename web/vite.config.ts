import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath, URL } from "node:url";
import { defineConfig, loadEnv } from "vite";
import { checkBuildEnv } from "./build-env.ts";

const isolation = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
};
const production = (relayer: string) => ({
  ...isolation,
  "Content-Security-Policy": [
    "default-src 'self'", "script-src 'self' 'wasm-unsafe-eval'", "worker-src 'self' blob:",
    "style-src 'self'", "img-src 'self' data:", ["connect-src 'self' https:", relayer && new URL(relayer).origin].filter(Boolean).join(" "),
    "object-src 'none'", "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'",
  ].join("; "),
  "X-Content-Type-Options": "nosniff",
});

export default defineConfig(({ command, mode }) => {
  if (command === "build" && mode === "production") checkBuildEnv(loadEnv(mode, process.cwd()));
  return {
    plugins: [react(), tailwindcss()],
    // The shared sources have their own node_modules; bundle one copy of each library.
    resolve: { dedupe: ["viem", "fflate"], alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
    server: { headers: isolation, fs: { allow: [".."] } },
    preview: { headers: production(loadEnv(mode, process.cwd()).VITE_RELAYER_URL ?? "") },
    worker: { format: "es" },
  };
});
