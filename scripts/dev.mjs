// Demo dev server: bundles demo/main.ts (with yjs included, it's an app) and serves demo/.
import { context } from "esbuild";

const ctx = await context({
  entryPoints: { main: "demo/main.ts", style: "src/style.css" },
  bundle: true,
  format: "esm",
  target: "es2022",
  sourcemap: true,
  outdir: "demo/dist",
  logLevel: "info",
});
await ctx.watch();
const port = Number(process.env.PORT) || 5173;
const host = process.env.HOST || "127.0.0.1";
const { hosts } = await ctx.serve({ servedir: "demo", port, host });
console.log(`Demo: http://${hosts[0]}:${port}/`);
