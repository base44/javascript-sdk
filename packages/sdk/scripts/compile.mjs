import { spawnSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";

const { version } = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));

const writeVersion = (value) =>
  writeFile(
    new URL("../src/version.generated.ts", import.meta.url),
    `// scripts/compile.mjs writes the package.json version here while it compiles. Do not edit.

export const SDK_VERSION = ${JSON.stringify(value)};
`
  );

await writeVersion(version);
const { status } = spawnSync("tsc", { shell: true, stdio: "inherit" });
await writeVersion("unspecified");
process.exitCode = status ?? 1;
