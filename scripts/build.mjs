// Bundles the library into dist/. yjs, y-protocols and lib0 stay external:
// two copies of Yjs in one page break sync silently.
import { build } from "esbuild";
import { copyFile, mkdir, rm } from "node:fs/promises";

const external = ["yjs", "y-protocols", "y-protocols/*", "lib0", "lib0/*"];

await rm("dist", { recursive: true, force: true });
await mkdir("dist", { recursive: true });

const common = {
  bundle: true,
  format: "esm",
  target: "es2022",
  sourcemap: true,
  external,
  logLevel: "info",
};

await Promise.all([
  build({ ...common, entryPoints: ["src/index.ts"], outfile: "dist/index.js", platform: "browser" }),
  build({ ...common, entryPoints: ["src/server.ts"], outfile: "dist/server.js", platform: "node" }),
]);
await copyFile("src/style.css", "dist/style.css");
