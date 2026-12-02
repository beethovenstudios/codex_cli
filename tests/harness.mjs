// What the cases that run the plugin's own module share: a module run in the plugin's own world, with the host answering the plugin's facts file.
// SPDX-License-Identifier: Apache-2.0

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { pluginDir } from "./cli_server.mjs";

/**
 * Runs @p source as a module of the plugin's own world (imports of "./lib/vendor.js" as `v`) on the engine @p engine; answers the JSON the source
 * leaves in globalThis.bvnCase. The host answers the plugin's own facts file and nothing else.
 */
export async function runVendor(engine, source) {
  const text = readFileSync(join(pluginDir, "cli.json"), "utf8");
  engine.onExit("module_op", (frame) => (frame.op === "asset.read" ? { ok: true, result: { text }, error_token: "" } : { ok: false, result: null, error_token: "unavailable" }));
  const answer = await engine.script(`import * as v from "./lib/vendor.js";\nif (typeof globalThis.console === "undefined") { globalThis.console = { log() {}, warn() {}, error() {} }; }\n${source}`);
  if (answer.error !== undefined) throw new Error(answer.error);
  return answer.value;
}
