// What the plugin reads of the CLI's streams: the recorded one-shot runs, the thinking that is not the reply, the thread each call gets, and the
// facts that say what the recordings prove.
// SPDX-License-Identifier: Apache-2.0
//
// The one-shot cases play the recorded lines to the process of a plain call on the text mode (the facts with the text mode proven); the server cases
// play two calls on one process from the recorded stream (tests/fixtures/server.ndjson) with the shell call of the first thread decided by its hook.
// The call's own usage record is the host client's, so the tokens are asserted on the answer.

import { test } from "node:test";
import assert from "node:assert/strict";

import { AcpReplay } from "./acp_replay.mjs";
import { startProcess } from "./codex.mjs";
import { awaitWritten, captureLines, captureText, captureTexts, pluginFacts, withCodex, withMethod, paramOf } from "./rig.mjs";

/** Plays the recorded lines @p lines to the one-shot process of a plain call on the text mode, ends it, and answers the call's answer body. */
async function runText(lines) {
  let body;
  await withCodex({ textMode: true }, async (rig) => {
    const { done } = await rig.call("reply with the word ready", {});
    const process = await rig.server(0);
    for (const line of lines) process.printRaw(`${line}\n`);
    process.exit(0);
    body = (await done).body;
  });
  return body;
}

// Reading the recorded one-word answer of a one-shot turn: the answer, once.
test("CodexCli.OneShotTranscript", async () => {
  const body = await runText(captureTexts("text.ndjson"));
  assert.equal(body.error, "", body.error);
  assert.equal(body.content, "ready");
  assert.ok(body.prompt_tokens > 0, "the turn's usage did not reach the answer");
});

// A turn that a hook rewrote still ends in its answer; the CLI's warning that hooks run unreviewed is a notice, not a failure of the turn, and its
// file-change items name no call.
test("CodexCli.OneShotTranscriptATurnWhoseHookRewrote", async () => {
  const body = await runText(captureTexts("text_patch.ndjson"));
  assert.equal(body.error, "", body.error);
  assert.notEqual(body.content, "");
});

// The model's thinking is in the stream beside its answer; only the answer is the reply, on the one-shot mode.
test("CodexCli.ReasoningIsNotTheReply", async () => {
  const body = await runText(captureTexts("text.ndjson"));
  assert.ok(!body.content.includes("The user"), body.content);
  assert.equal(body.content, "ready");
});

/** Two plain calls on one process, their threads asked for in the order the calls were sent and answered by the recorded stream of the process
 *  (server.ndjson): THREAD-1 for the first and THREAD-2 for the second. The replay is not played. */
async function recordedPair(rig, firstExtra) {
  const { done: first, process } = await startProcess(rig, firstExtra);
  await awaitWritten(rig, process, "thread/start", 1);
  const second = (await rig.call("reply with the word ready", {})).done;
  await awaitWritten(rig, process, "thread/start", 2);
  const lines = captureTexts("server.ndjson");
  lines.splice(1, 0, '{"id":3,"tag":"thread:call-2","result":{"thread":{"id":"THREAD-2"}}}');
  return { first, second, process, replay: AcpReplay.ofNdjson(`${lines.join("\n")}\n`) };
}

/** Plays the four steps that answer both threads of a pair, waits until the library has written both turns, decides the first thread's shell call by
 *  its hook (so the stream's report of it pairs with a decision), plays the rest and answers both bodies. */
async function playPair(rig, pair) {
  assert.ok(await pair.replay.playUntil(pair.process, 4), pair.replay.why);
  await awaitWritten(rig, pair.process, "turn/start", 2);
  const input = { ...captureLines("server_hooks.ndjson").find((one) => one.hook_event_name === "PreToolUse" && one.tool_name === "Bash"), session_id: "THREAD-1" };
  const printed = await rig.hookOf(input);
  assert.equal(printed?.hookSpecificOutput?.permissionDecision, "allow", "the first thread's shell call was not allowed");
  assert.ok(await pair.replay.play(pair.process), pair.replay.why);
  return [(await pair.first).body, (await pair.second).body];
}

// The same on the server mode: the thinking of the second thread is in its stream, and its call replies with the answer.
test("CodexCli.ReasoningIsNotTheReplyOnTheServerMode", () =>
  withCodex({}, async (rig) => {
    const pair = await recordedPair(rig, { agent: "pair-agent" });
    const [first, second] = await playPair(rig, pair);
    assert.equal(second.error, "", second.error);
    assert.equal(second.content, "beta");
    assert.ok(!second.content.includes("wants the word beta"));
    assert.equal(first.content, "alpha");
  }));

// A call gets a thread of its own, made for it and never resumed; two calls on one process are told apart by their thread, so each one's answer is its
// own, and the tool the first thread ran is paired with the decision its hook drew.
test("CodexCli.FreshThreadPerCall", () =>
  withCodex({}, async (rig) => {
    const pair = await recordedPair(rig, { agent: "pair-agent" });
    const threads = withMethod(pair.process.lines(), "thread/start");
    assert.equal(threads.length, 2);
    assert.notEqual(threads[0].id, threads[1].id, "two calls shared a request");
    for (const thread of threads) {
      assert.equal(thread.params.ephemeral, true);
      assert.ok(!("threadId" in thread.params));
    }
    const [first, second] = await playPair(rig, pair);
    assert.deepEqual(withMethod(pair.process.lines(), "thread/resume"), []);
    assert.equal(first.error, "", `the stream's report of the served call did not pair: ${first.error}`);
    assert.equal(first.content, "alpha");
    assert.equal(second.error, "", second.error);
    assert.equal(second.content, "beta");
  }));

// Every run has a home of its own, which carries the login of the user's own home. The plugin offers the CLI's own command to log in, and none to
// check a login (no answer of a logged-in status is recorded) and none to list models from the CLI's catalog.
test("CodexCli.StatusFromLoginStatus", () => {
  const facts = pluginFacts();
  assert.deepEqual(facts.login_args, ["login"]);
  for (const name of ["status_args", "list_models_args"]) assert.deepEqual(facts[name] ?? [], [], name);
  return Promise.resolve();
});

/** The values of every `-c key=value` pair of @p args whose key is @p key. */
const configValues = (args, key) => args.flatMap((arg, at) => (arg === "-c" && String(args[at + 1]).startsWith(`${key}=`) ? [args[at + 1].slice(key.length + 1)] : []));

/** No instruction file above the session folder reaches a call, and the mode runs from a folder inside a repository: the setting that ends the walk up to
 *  the repository's root makes the folder its own root. */
async function expectInstructionFilesAreOff(textMode) {
  await withCodex({ textMode }, async (rig) => {
    const mode = pluginFacts().modes[textMode ? "text" : "server"];
    assert.equal(mode.outside_repository ?? true, false);
    const { process } = await rig.started();
    assert.deepEqual(configValues(process.child.argv, "project_root_markers"), ["[]"]);
    // The files of the folder that no instruction walk may stop at are not written there.
    for (const path of (await rig.engine.folderLog()).writes) assert.ok(!path.includes("AGENTS"), path);
    // The keys that make the CLI reach for an account of the user's are removed from its environment.
    for (const name of ["CODEX_API_KEY", "CODEX_ACCESS_TOKEN"]) assert.ok(process.child.envUnset.includes(name), name);
  });
}

// No instruction file above the session folder reaches a call on the server mode.
test("CodexCli.InstructionFilesFromParentsAreOff", () => expectInstructionFilesAreOff(false));
// The same keeping-out holds on the one-shot mode.
test("CodexCli.InstructionFilesFromParentsAreOffOnTheTextMode", () => expectInstructionFilesAreOff(true));

// The recordings are read by the modes they were taken on: the mode marked served has its stream and the inputs of its hooks, and the facts name the
// recordings that prove it and every file a person edited.
test("CodexCli.RecordingsReplay", () => {
  const facts = pluginFacts();
  assert.ok(Object.keys(facts.tools).length > 0);
  for (const [name, mode] of Object.entries(facts.modes)) {
    if (mode.served === "proven") {
      assert.notEqual(captureText(`${name}.ndjson`), "", `${name} is marked served with no stream`);
      assert.notEqual(captureText(`${name}_hooks.ndjson`), "", `${name} is marked served with no hook inputs`);
    }
  }
  // The one-shot mode is not served: its items cannot be paired with a decision.
  assert.equal(facts.modes.text.served, "unproven");
  assert.ok("modes.server.served" in facts.sources);
  for (const proof of ["server.ndjson", "server_hooks.ndjson"]) assert.ok(facts.sources["modes.server.served"].includes(proof), `modes.server.served does not name ${proof}`);
  assert.ok(facts.sources["modes.text.served"]);
  assert.ok("fixtures.hand_edited" in facts.sources);
  for (const file of ["text.ndjson", "text_patch.ndjson", "tools.json", "server.ndjson", "server_hooks.ndjson"]) {
    assert.ok(facts.sources["fixtures.hand_edited"].includes(file), `fixtures.hand_edited does not name ${file}`);
    const text = captureText(file);
    assert.notEqual(text, "", file);
    assert.ok(!text.includes("Users") && !text.includes("DESKTOP-"), file);
    assert.ok(!/[A-Za-z]:[\\/]+projects/.test(text), file);
  }
  return Promise.resolve();
});

// The facts say why a mode that is not proven is so, and each proven mode names its recordings; the plugin offers no model from a login, and its table
// is its own.
test("CodexCli.ItsFactsSayWhyAnUnprovenModeIsSo", () => {
  const facts = pluginFacts();
  const modes = [...Object.entries(facts.modes).map(([key, mode]) => [`modes.${key}`, mode]), ["mcp", facts.mcp]];
  assert.equal(modes.length, 3);
  for (const [name, mode] of modes) {
    assert.ok(facts.sources[`${name}.served`], mode.served === "proven" ? "a proven mode names no recording that proves it" : `${name}: an unproven mode does not say why it is so`);
  }
  assert.equal(facts.modes.text.served, "unproven");
  assert.ok(!("model_names" in facts));
  assert.equal(facts.models.length, 8);
  return Promise.resolve();
});
