// Reasoning items and token-usage updates in Codex's recorded stream stamp a heartbeat onto the caller's watch.
// SPDX-License-Identifier: Apache-2.0

import { test } from "node:test";
import assert from "node:assert/strict";

import { AcpReplay } from "./acp_replay.mjs";
import { startProcess } from "./codex.mjs";
import { awaitWritten, captureLines, captureTexts, withCodex } from "./rig.mjs";

test("CliHeartbeat.CodexReasoningAndUsageAreAHeartbeat", () =>
  withCodex({}, async (rig) => {
    const { done: first, process } = await startProcess(rig, { agent: "pair-agent" });
    await awaitWritten(rig, process, "thread/start", 1);
    const secondCall = (await rig.call("reply with the word ready", { watched: true, heartbeat_note_ms: 1 })).done;
    await awaitWritten(rig, process, "thread/start", 2);
    const lines = captureTexts("server.ndjson");
    lines.splice(1, 0, '{"id":3,"tag":"thread:call-2","result":{"thread":{"id":"THREAD-2"}}}');
    const replay = AcpReplay.ofNdjson(`${lines.join("\n")}\n`);
    assert.ok(await replay.playUntil(process, 4), replay.why);
    await awaitWritten(rig, process, "turn/start", 2);
    const input = { ...captureLines("server_hooks.ndjson").find((one) => one.hook_event_name === "PreToolUse" && one.tool_name === "Bash"), session_id: "THREAD-1" };
    assert.equal((await rig.hookOf(input)).hookSpecificOutput.permissionDecision, "allow");
    const notes = () => secondCall.deltas.filter((delta) => delta.heartbeat !== undefined);
    assert.ok(await replay.play(process), replay.why);
    const body = (await secondCall).body;
    await first;
    assert.equal(body.error, "", body.error);
    assert.ok(notes().length > 0, "codex reasoning/usage did not stamp a heartbeat");
  }));
