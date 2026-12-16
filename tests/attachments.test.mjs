// Files of a message on the Codex plugin: Codex declares no native class (the app server's image item is not recorded on this plugin yet,
// so nothing is claimed), and a turn that carried files answers, at its end, what became of each one: its drawn text when the ask
// held one for it, none when it did not.
// SPDX-License-Identifier: Apache-2.0
//
// Each case runs the plugin's own reader in the engine's module world, as replay.mjs does: the start and the open of a call are given
// the descriptors the host's ask carries, and the end of the turn is read line by line.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { loadEngine } from "./replay.mjs";
import { pluginDir } from "./rig.mjs";

/** A descriptor as the host's ask carries it. */
const descriptor = (id, drawn) => ({ id, name: `${id}.png`, class: "image", mime: "image/png", size: 4096, digest: "3f2a91c0aaaa1111",
                                    path: `/ram/sessions/attachments/17/attachment-${id}.png`, drawn_segment: drawn });

const FILES = [descriptor("17-1", "attachment:3f2a91c0aaaa:0"), descriptor("17-2", "")];

const SETUP = `import * as v from "./lib/vendor.js";
const relay = { mcp: ["/replay/relay", "mcp"], hook: ["/replay/relay", "hook"] };
const done = { method: "turn/completed", params: { threadId: "T1", turn: { id: "TURN-1", items: [], status: "completed" } } };
let state = v.cliStart({ mode: "mcp", request: { dir: "/replay", server_name: "bvn", relay } }).state;
let failure = "";
let events = [];
try {
`;
const TEARDOWN = `
  state = Object.assign({}, state, { threads: { T1: "call-1" } });
  events = v.cliLine({ message: done, state }).events;
} catch (thrown) { failure = String(thrown); }
globalThis.bvnCase = JSON.stringify({ events, failure });
`;

/** The events the turn's end reads as, after @p body has opened and fed the call. */
async function endOf(body) {
  const engine = await loadEngine();
  try {
    const answer = await engine.script(SETUP + body + TEARDOWN);
    assert.equal(answer.error, undefined, "the module failed");
    assert.equal(answer.value.failure, "", "the reader threw");
    return answer.value.events;
  } finally { engine.stop(); }
}

const usedOf = (events) => events.filter((event) => event.name === "attachment_used").map((event) => ({ id: event.id, used: event.used }));

// A turn's open carries two files: the one with a drawn text is answered drawn, the one without is answered none, both before the turn's end.
test("CodexAttachments.ATurnEndAnswersEachFileDrawnOrNone", async () => {
  const events = await endOf(`  state = v.cliOpen({ state, call: "call-1", request: { dir: "/replay", transcript: "go", server_name: "bvn", relay, attachments: ${JSON.stringify(FILES)} } }).state;`);

  assert.deepEqual(usedOf(events), [{ id: "17-1", used: "drawn" }, { id: "17-2", used: "none" }]);
  const end = events.findIndex((event) => event.name === "turn_end");
  assert.ok(end > events.findIndex((event) => event.name === "attachment_used"), "the answers must come before the turn's end");
  assert.ok(events.filter((event) => event.name === "attachment_used").every((event) => event.call === "call-1"), "an answer names its call");
});

// The files of a later turn on the same thread (given with that turn's request) are answered the same way.
test("CodexAttachments.TheFilesOfALaterTurnAreAnsweredToo", async () => {
  const events = await endOf(`  state = v.cliOpen({ state, call: "call-1", request: { dir: "/replay", transcript: "go", server_name: "bvn", relay, attachments: [] } }).state;
  state = Object.assign({}, state, { threads: { T1: "call-1" } });
  state = v.cliSend({ state, call: "call-1", text: "again", request: { attachments: ${JSON.stringify(FILES)} } }).state;`);

  assert.deepEqual(usedOf(events), [{ id: "17-1", used: "drawn" }, { id: "17-2", used: "none" }]);
});

// A turn with no files answers none of them.
test("CodexAttachments.ATurnWithNoFilesAnswersNothing", async () => {
  const events = await endOf(`  state = v.cliOpen({ state, call: "call-1", request: { dir: "/replay", transcript: "go", server_name: "bvn", relay, attachments: [] } }).state;`);

  assert.deepEqual(usedOf(events), []);
  assert.ok(events.some((event) => event.name === "turn_end"));
});

/** Every key named @p names anywhere in @p value. */
function keysNamed(value, names, found = []) {
  if (value === null || typeof value !== "object") return found;
  for (const [key, inner] of Object.entries(value)) {
    if (names.includes(key)) found.push(key);
    keysNamed(inner, names, found);
  }
  return found;
}

// Codex declares no native class, no size cap and no recording format: no file reaches it as it is, and its catalog entries take text only.
test("CodexAttachments.ItDeclaresNoNativeClasses", () => {
  const facts = JSON.parse(readFileSync(join(pluginDir, "cli.json"), "utf8"));
  assert.deepEqual(keysNamed(facts, ["attachments", "attachment_max_mb", "audio_formats"]), []);
  const vendor = readFileSync(join(pluginDir, "lib", "vendor.js"), "utf8");
  assert.ok(/input_modalities: \["text"\]/.test(vendor), "a catalog entry no longer takes text only");
  assert.ok(!/input_modalities: \[[^\]]*"image"/.test(vendor), "a catalog entry takes images");
});
