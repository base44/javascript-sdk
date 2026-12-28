import { readFile, writeFile } from "node:fs/promises";

const PLACEHOLDER = '"0.0.0-source"';
const target = new URL("../dist/utils/client-identity.js", import.meta.url);

const { version } = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
const source = await readFile(target, "utf8");
if (source.split(PLACEHOLDER).length !== 2) {
  throw new Error(`Expected ${PLACEHOLDER} exactly once in ${target.pathname}`);
}
await writeFile(target, source.replace(PLACEHOLDER, JSON.stringify(version)));
