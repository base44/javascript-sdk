import { readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { rolldown } from "rolldown";

const outDir = fileURLToPath(new URL("../dist/modules/payments/iap/", import.meta.url));
const transport = fileURLToPath(new URL("./iap-fetch.mjs", import.meta.url));
const build = await rolldown({
  input: join(outDir, "index.js"),
  platform: "node",
  resolve: { alias: { "node-fetch": transport } },
});

try {
  // CommonJS preserves lazy Apple initialization and lets Node and the Workers compiler resolve Node builtins.
  const { output } = await build.write({
    dir: outDir,
    format: "cjs",
    entryFileNames: "index.cjs",
    chunkFileNames: "apple-library.cjs",
    minify: true,
    comments: { legal: true },
  });

  const packages = new Set();
  for (const chunk of output) {
    if (chunk.type !== "chunk") continue;
    for (const id of chunk.moduleIds) {
      const root = id.match(/^(.*[/\\]node_modules[/\\](?:@[^/\\]+[/\\])?[^/\\]+)[/\\]/)?.[1];
      if (root) packages.add(root);
    }
  }
  const notices = [];
  for (const root of packages) {
    const { name, version } = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
    const names = (await readdir(root)).filter((file) => /^(license|licence|copying|notice)([.-]|$)/i.test(file));
    const paths = names.sort().map((file) => join(root, file));
    // Some packages, including jsrsasign, omit their license file from the npm tarball.
    if (!paths.length) paths.push(new URL(`./iap-licenses/${name}-${version}.txt`, import.meta.url));
    const licenses = await Promise.all(paths.map((file) => readFile(file, "utf8")));
    notices.push(`${name}@${version}\n\n${licenses.join("\n\n").trim()}`);
  }
  await writeFile(join(outDir, "THIRD-PARTY-NOTICES.txt"), notices.sort().join("\n\n") + "\n");
} finally {
  await build.close();
}
