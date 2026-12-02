// Bundles the compiled agent and everything it imports into one ES module, dist/bundle.js.
// Some dependencies are CommonJS packages that require() ES-only packages. Hosts whose module
// loader can't require() an ES module, such as Vercel's production runtime, can still load the bundle.
import { build } from "esbuild";

await build({
  entryPoints: ["dist/index.js"],
  outfile: "dist/bundle.js",
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  // Optional native speed-ups that `ws` loads only when they are installed.
  external: ["bufferutil", "utf-8-validate"],
  // Bundled CommonJS code calls require() for Node's built-in modules, so give it a real one.
  banner: {
    js: 'import { createRequire as __agentCreateRequire } from "node:module"; const require = __agentCreateRequire(import.meta.url);',
  },
  logLevel: "warning",
});
