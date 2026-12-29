import fs from "node:fs";
import path from "node:path";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";

/**
 * Ficheros que pdf.js pide aparte: decodificadores wasm de imágenes (JPEG 2000, JBIG2: los diagramas de muchos libros
 * escaneados), fuentes estándar, CMaps y perfiles de color. Se sirven en /pdfjs/ tal cual vienen en pdfjs-dist.
 */
function pdfjsAssets(): Plugin {
  const root = path.resolve("node_modules/pdfjs-dist");
  const dirs = ["wasm", "standard_fonts", "cmaps", "iccs"];
  return {
    name: "pdfjs-assets",
    configureServer(server) {
      server.middlewares.use(`${server.config.base}pdfjs/`, (req, res, next) => {
        const f = path.join(root, decodeURIComponent((req.url ?? "").split("?")[0]));
        if (!dirs.some((d) => f.startsWith(path.join(root, d) + path.sep)) || !fs.existsSync(f)) return next();
        res.setHeader("Content-Type", f.endsWith(".wasm") ? "application/wasm" : "application/octet-stream");
        res.end(fs.readFileSync(f));
      });
    },
    generateBundle() {
      for (const d of dirs) {
        for (const name of fs.readdirSync(path.join(root, d))) {
          if (name.startsWith("LICENSE")) continue;
          this.emitFile({ type: "asset", fileName: `pdfjs/${d}/${name}`, source: fs.readFileSync(path.join(root, d, name)) });
        }
      }
    },
  };
}

export default defineConfig({
  // En GitHub Pages la app vive en /<repo>/; el workflow de despliegue pasa BASE_PATH
  base: process.env.BASE_PATH ?? "/",
  plugins: [
    react(),
    pdfjsAssets(),
    VitePWA({
      registerType: "autoUpdate",
      includeAssets: ["favicon-64.png", "apple-touch-icon.png"],
      workbox: {
        // Stockfish (~7 MB de wasm) y los ficheros aparte de pdf.js se cachean al primer uso, no en la instalación
        globIgnores: ["**/stockfish/**", "**/pdfjs/**"],
        // pdf.js trae su worker como .mjs (~1,3 MB): también va a la caché para leer sin conexión
        globPatterns: ["**/*.{js,mjs,wasm,css,html}"],
        runtimeCaching: [{
          urlPattern: ({ url }) => url.pathname.includes("/stockfish/"),
          handler: "CacheFirst",
          options: { cacheName: "stockfish" },
        }, {
          urlPattern: ({ url }) => url.pathname.includes("/pdfjs/"),
          handler: "CacheFirst",
          options: { cacheName: "pdfjs" },
        }],
      },
      manifest: {
        id: ".",
        name: "Woodpecker",
        description: "Woodpecker Method tactics trainer and opening repertoire trainer",
        short_name: "Woodpecker",
        start_url: ".",
        scope: ".",
        display: "standalone",
        orientation: "portrait",
        background_color: "#161512",
        theme_color: "#161512",
        icons: [
          { src: "pwa-192.png", sizes: "192x192", type: "image/png" },
          { src: "pwa-512.png", sizes: "512x512", type: "image/png" },
          { src: "pwa-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
    }),
  ],
});