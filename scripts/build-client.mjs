// Client bundler for the standalone deploy.
//
// Reproduces the canonical Bun.build() configuration from
// @hatch/space-sdk/build (entrypoint, outdir, NODE_ENV define, asset
// naming, tailwind plugin) WITHOUT the HATCH_SPACES_BUILD_DRIVER guard —
// that guard exists to stop hand-builds inside Muse, where the artifact
// pipeline owns the build. Here, outside Muse, this script IS the build.
//
// The client imports `actionFields` from "@hatch/space-sdk/fields" with
// `{ type: "macro" }`, which Bun resolves natively, so the SDK's
// plain-fields plugin is not needed here.

import { rm } from "node:fs/promises";
import { basename } from "node:path";
import tailwindPlugin from "bun-plugin-tailwind";

const ENTRY = "./client/index.html";
const OUTDIR = "./client/dist";
const PLATFORM_VERSION = 33;

await rm(OUTDIR, { force: true, recursive: true });

const result = await Bun.build({
  entrypoints: [ENTRY],
  outdir: OUTDIR,
  minify: true,
  define: {
    "process.env.NODE_ENV": JSON.stringify("production"),
    __HATCH_SPACE_PLATFORM_VERSION__: JSON.stringify(PLATFORM_VERSION),
  },
  naming: {
    asset: "assets/[name]-[hash].[ext]",
    chunk: "assets/[name]-[hash].[ext]",
    entry: "[name].[ext]",
  },
  plugins: [tailwindPlugin],
});

if (!result.success) {
  for (const log of result.logs) console.error(log);
  throw new Error("buildClient() failed; see logged diagnostics");
}

// Bun writes imported assets to `naming.asset` but emits the JS/CSS import
// URL as a bare `./<name>-<hash>.<ext>` — re-prefix only those to
// `./assets/...` (same post-processing as the SDK's canonical builder).
const assetFiles = result.outputs
  .filter((output) => output.kind === "asset")
  .map((output) => basename(output.path));
for (const output of result.outputs) {
  if (!/\.(js|css|html)$/.test(output.path)) continue;
  let text = await output.text();
  let changed = false;
  for (const name of assetFiles) {
    const bare = `./${name}`;
    if (text.includes(bare)) {
      text = text.split(bare).join(`./assets/${name}`);
      changed = true;
    }
  }
  if (changed) await Bun.write(output.path, text);
}

// Arquivos públicos fixos (ex.: maiafood.apk, o aplicativo Android que
// conecta na maquininha Bluetooth antiga) vão para a raiz do dist,
// servidos em maiafood.com.br/maiafood.apk.
import { cp } from "node:fs/promises";
import { existsSync } from "node:fs";
if (existsSync("./client/public")) {
  await cp("./client/public", OUTDIR, { recursive: true });
}

console.log(`client built -> ${OUTDIR}`);
