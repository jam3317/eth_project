import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// base "./" makes the build work from any sub-path (e.g. GitHub Pages /eth_project/).
export default defineConfig({
  plugins: [react()],
  base: "./",
});
