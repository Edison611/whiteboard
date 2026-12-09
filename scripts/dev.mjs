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
const { hosts } = await ctx.serve({ servedir: "demo", port });
console.log(`Demo: http://${hosts.includes("127.0.0.1") ? "127.0.0.1" : "localhost"}:${port}/`);
