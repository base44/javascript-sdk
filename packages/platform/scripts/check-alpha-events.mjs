#!/usr/bin/env node
// Fails when the built package's webhook event types include an alpha event, which isn't a public
// contract yet and must not ship by accident:
//   npm run check:alpha-events            # after `npm run build`
//   npm run check:alpha-events -- --allow # names them, but passes
// manual-publish.yml runs it before publishing @base44/platform; its `allow_alpha_events` input passes --allow.
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const moduleIndex = process.argv.indexOf("--module"); // A stand-in for the build, for the tests.
const built =
  moduleIndex === -1 ? path.join(here, "../dist/server/modules/webhooks.events.generated.js") : path.resolve(process.argv[moduleIndex + 1]);
const allow = process.argv.includes("--allow");

const { WEBHOOK_EVENT_MATURITY } = await import(pathToFileURL(built).href).catch(error => {
  throw new Error(`Couldn't load ${built}; run \`npm run build\` first. ${error.message}`);
});
if (!WEBHOOK_EVENT_MATURITY) throw new Error(`${built} exports no WEBHOOK_EVENT_MATURITY`);

const alpha = Object.entries(WEBHOOK_EVENT_MATURITY)
  .filter(([, maturity]) => maturity === "alpha")
  .map(([type]) => type);

if (!alpha.length) {
  console.log(`No alpha webhook events in the build (${Object.keys(WEBHOOK_EVENT_MATURITY).length} event types).`);
} else if (allow) {
  console.log(`::warning::Publishing alpha webhook events, as allowed: ${alpha.join(", ")}`);
} else {
  console.error(
    `::error::The build includes alpha webhook events: ${alpha.join(", ")}. ` +
      "They aren't a public contract yet. Rerun the publish with allow_alpha_events to ship them anyway.",
  );
  process.exit(1);
}
