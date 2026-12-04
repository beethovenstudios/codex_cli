// The one replay core of this plugin's recordings: each listed stream is read, line after line, by the plugin's own cliLine in the plugin's module
// world, and the events, the final state and any failure come back as one JSON object. The test (replay.test.mjs) reads the stored expectation
// beside the recording and compares; run `node tests/replay.mjs --write` (with BVN_BEETHOVEN set) to write the expectations from today's reader.
// SPDX-License-Identifier: Apache-2.0

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { beethoven, caseEngine } from "./beethoven.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const pluginDir = (process.env.BVN_PLUGIN_CHECKOUTS ? join(process.env.BVN_PLUGIN_CHECKOUTS, "codex_cli") : join(here, "..")).replaceAll("\\", "/");

/** The state after the vendor's own start of a one-shot call (the text mode). */
const TEXT_SETUP = 'state = v.cliStart({ mode: "text", request: { dir: "/replay", transcript: "go", relay: {} } }).state;\n';
/** The served process: the app-server started on the server mode and one plain call opened on it; the first message of the companion names the thread. */
const SERVER_SETUP = 'state = v.cliStart({ mode: "server", request: { dir: "/replay", relay: {} } }).state;\n'
  + 'state = v.cliOpen({ state, call: "call-1", request: { dir: "/replay", transcript: "go", relay: {} } }).state;\n';
/** The coordinator process (the mcp mode): started with the server named bvn and its relay words, and the coordinator's call opened on it. */
const COORDINATOR_SETUP = 'const relay = { mcp: ["/replay/relay", "mcp"], hook: ["/replay/relay", "hook"] };\n'
  + 'state = v.cliStart({ mode: "mcp", request: { dir: "/replay", server_name: "bvn", relay } }).state;\n'
  + 'state = v.cliOpen({ state, call: "call-1", request: { dir: "/replay", transcript: "go", server_name: "bvn", relay } }).state;\n';

/** One recording: file, seed, setup, feed ("line", "message" or "hook"), the companion stream of a hook recording and how many of its messages are read first. */
export const RECORDINGS = [
  { file: "text.ndjson", seed: {}, setup: TEXT_SETUP, feed: "line" },
  { file: "text_patch.ndjson", seed: {}, setup: TEXT_SETUP, feed: "line" },
  { file: "server_hooks.ndjson", seed: {}, setup: SERVER_SETUP, feed: "hook", companion: "server.ndjson", after: 1, reads_facts: false },
  { file: "mcp_hooks.ndjson", seed: {}, setup: COORDINATOR_SETUP, feed: "hook", companion: "mcp.ndjson", after: 1, reads_facts: false },
  { file: "mcp.ndjson", seed: {}, setup: COORDINATOR_SETUP, feed: "message" },
];

const linesOf = (text) => text.split(/\r?\n/).filter((line) => line !== "");
const fixture = (file) => readFileSync(join(here, "fixtures", file), "utf8");
export const expectedPath = (file) => join(here, "fixtures", "expected", `${file}.events.json`);

/** The messages of a recording, each parsed; a line that is no JSON is left out. */
function messagesOf(file) {
  const out = [];
  for (const line of linesOf(fixture(file))) {
    try { out.push(JSON.parse(line)); } catch (failure) { console.error(`${file}: a line is no JSON (${failure.message}); the message feed skips it`); }
  }
  return out;
}

/** The module that replays @p recording, as source for the plugin's module world. */
function sourceOf(recording) {
  const lines = linesOf(fixture(recording.file));
  if (recording.feed === "hook") {
    const inputs = lines.map((line) => { try { return JSON.parse(line); } catch (failure) { console.error(`${recording.file}: ${failure.message}`); return null; } });
    const facts = JSON.parse(readFileSync(join(pluginDir, "cli.json"), "utf8"));
    const companion = recording.companion ? messagesOf(recording.companion) : [];
    return `import * as hostFacts from "plugin:cli_host/lib/facts.js";
hostFacts.bindVendor(v);
const recorded = ${JSON.stringify(inputs)};
let inputs = [];
const messages = ${JSON.stringify(companion)};
const after = ${recording.after ?? 0};
const facts = ${JSON.stringify(facts)};
let state = ${JSON.stringify(recording.seed)};
let learned = {};
const events = [];
let then = null;
let failure = "";
try {
  inputs = recorded.map((line) => (line));
${recording.setup}  for (const message of messages.slice(0, after)) state = v.cliLine({ message, state, learned }).state;
  for (const input of inputs) {
    const known = Object.assign({}, state, learned);
    const read = v.cliHook({ input, state: known, facts, shell: "" });
    const { state: kept, ...shown } = read;
    events.push(shown);
    for (const name of Object.keys(kept || {})) {
      if (JSON.stringify(kept[name]) !== JSON.stringify(known[name])) learned[name] = kept[name];
    }
  }
} catch (thrown) { failure = String(thrown); }
globalThis.bvnCase = JSON.stringify({ events, learned, then, state, failure });
`;
  }
  const messages = recording.feed === "message";
  const reading = messages
    ? `    let message;
    try { message = JSON.parse(line); } catch (unread) { continue; }
    const read = v.cliLine({ message, state });
    for (const request of read.rpc || []) rpc.push(request);
`
    : "    const read = v.cliLine({ line, state });\n";
  return `const lines = ${JSON.stringify(lines)};
let state = ${JSON.stringify(recording.seed)};
const events = [];
const rpc = [];
let failure = "";
try {
${recording.setup}  for (const line of lines) {
${reading}    state = read.state;
    for (const event of read.events) events.push(event);
  }
} catch (thrown) { failure = String(thrown); }
globalThis.bvnCase = JSON.stringify(${messages ? "{ events, rpc, state, failure }" : "{ events, state, failure }"});
`;
}

/** What the plugin's reader gives for @p recording on @p engine: {events, state, failure, logged ...}. */
export async function replay(engine, recording) {
  const text = readFileSync(join(pluginDir, "cli.json"), "utf8");
  const logged = [];
  engine.onExit("module_op", (frame) => {
    if (frame.op === "log.write") { logged.push(frame.args ?? {}); return { ok: true, result: {}, error_token: "" }; }
    if (recording.reads_facts && frame.op === "asset.read") return { ok: true, result: { text }, error_token: "" };
    return { ok: false, result: null, error_token: "unavailable" };
  });
  const answer = await engine.script(`import * as v from "./lib/vendor.js";\n${sourceOf(recording)}`);
  if (answer.error !== undefined) return { events: [], state: null, failure: `the module failed: ${answer.error}`, logged };
  return { ...answer.value, logged };
}

/** Loads the plugin on the library in a fresh engine and answers it: a case takes its engine from caseEngine(); the --write script, which owns its process, passes beethoven. */
export async function loadEngine(make = caseEngine) {
  const engine = await make();
  engine.onExit("serve", (frame) => (frame.op === "open_key" ? { ok: true, stage_root: "/ram/served/k/project", working_dir: "", server_name: "bvn", served: [] } : {}));
  await engine.load({ folder: pluginDir, libraries: { cli_host: engine.library("cli_host") }, files: {}, programs: { codex: "/ram/bin/codex" } });
  return engine;
}

if (process.argv.includes("--write")) {
  for (const recording of RECORDINGS) {
    const engine = await loadEngine(beethoven);
    try {
      mkdirSync(dirname(expectedPath(recording.file)), { recursive: true });
      writeFileSync(expectedPath(recording.file), `${JSON.stringify(await replay(engine, recording), null, 2)}\n`);
      console.log(`wrote ${expectedPath(recording.file)}`);
    } finally { engine.stop(); }
  }
}
