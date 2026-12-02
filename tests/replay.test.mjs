// The net under every change of the plugin's reader: each recorded stream is read, line after line, by the plugin's own cliLine, and the whole
// ordered list of events (with the final state) is compared with the expectation stored beside the recording (tests/replay.mjs --write writes it).
// SPDX-License-Identifier: Apache-2.0

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { RECORDINGS, expectedPath, loadEngine, replay } from "./replay.mjs";

/** The recording is read by the plugin's reader line after line and gives exactly the events (and final state) stored beside it. A change of a
 *  reader that moves an event, drops one or adds one shows here, whatever the per-case tests pin. */
function replaysToItsStoredExpectation(file) {
  return async () => {
    const recording = RECORDINGS.find((one) => one.file === file);
    assert.ok(recording, `${file} is not in the list of recordings replayed`);
    const engine = await loadEngine();
    try {
      const now = await replay(engine, recording);
      assert.equal(now.failure, "", `the reader threw while replaying ${file}`);
      const stored = JSON.parse(readFileSync(expectedPath(file), "utf8"));
      assert.deepEqual(now, stored, `${file} no longer replays to its stored expectation`);
    } finally { engine.stop(); }
  };
}

test("Recordings/CliPluginReplay.ReplaysToItsStoredExpectation/codex_cli_text_ndjson", replaysToItsStoredExpectation("text.ndjson"));
test("Recordings/CliPluginReplay.ReplaysToItsStoredExpectation/codex_cli_text_patch_ndjson", replaysToItsStoredExpectation("text_patch.ndjson"));
test("Recordings/CliPluginReplay.ReplaysToItsStoredExpectation/codex_cli_server_hooks_ndjson", replaysToItsStoredExpectation("server_hooks.ndjson"));
test("Recordings/CliPluginReplay.ReplaysToItsStoredExpectation/codex_cli_mcp_hooks_ndjson", replaysToItsStoredExpectation("mcp_hooks.ndjson"));
test("Recordings/CliPluginReplay.ReplaysToItsStoredExpectation/codex_cli_mcp_ndjson", replaysToItsStoredExpectation("mcp.ndjson"));

// Every recording listed is one of the five above.
test("CliPluginReplayInventory.EveryRecordingHasAnExpectation", () => {
  assert.equal(RECORDINGS.length, 5);
  return Promise.resolve();
});

// Every fixture is either replayed here or has a reason it is not: a new fixture file must be accounted for, and an entry of the list must name a file
// that exists.
test("CliPluginReplayInventory.EveryFixtureIsReplayedOrHasAReasonItIsNot", async () => {
  const { existsSync, readdirSync, statSync } = await import("node:fs");
  const { join, dirname } = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const folder = join(dirname(fileURLToPath(import.meta.url)), "fixtures");
  const replayed = new Set(RECORDINGS.map((recording) => recording.file));
  /** Why a fixture that is not replayed here is not; empty when no reason is known. */
  const reason = (file) => {
    if (file.startsWith("process_") && file.endsWith(".json")) return "a recorded process run: replayed by the vendor's cases through the rig";
    if (file === "server.ndjson") return "the stream of two calls at once on one process: its second thread belongs to a second call, which the cases open";
    if (file.endsWith(".json")) return "a recorded answer of one command or ask (a listing, a route request): read by the vendor's case";
    if (file.endsWith(".txt")) return "the one-line output of a command (a version, an update): read by the vendor's case";
    return "";
  };
  for (const file of readdirSync(folder)) {
    if (!statSync(join(folder, file)).isFile() || file === "forbidden_args.txt") continue;
    assert.ok(replayed.has(file) || reason(file) !== "", `${file} is neither replayed by replay.test.mjs nor given a reason it is not`);
  }
  for (const file of replayed) assert.ok(existsSync(join(folder, file)), `${file} is listed as replayed and does not exist`);
});
