// Storybook builds the stories with this configuration. The shipped clients
// are built by scripts/build-current-web.ts and never see it.
import { fileURLToPath } from "node:url";
import tailwind from "@tailwindcss/vite";
import { defineConfig, type UserConfig } from "vite";
import solid from "vite-plugin-solid";

const repository = fileURLToPath(new URL("../..", import.meta.url));

const config: UserConfig = defineConfig({
  plugins: [solid(), tailwind()],
  // The components resolve solid-js from the repository root and the renderer
  // from this folder. Two copies would not share reactivity.
  resolve: { dedupe: ["solid-js"] },
  server: { fs: { allow: [repository] } },
});
export default config;
