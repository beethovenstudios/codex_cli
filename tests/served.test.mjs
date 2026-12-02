// The hook's calls served through the serve exit: the call a hook belongs to, the agent it is served under, the answers the hook prints, the approval
// the CLI asks for a call its hook rewrote, and the relay's fail answer.
// SPDX-License-Identifier: Apache-2.0
//
// Each case opens a call on a process (tests/codex.mjs openCall) offered to an agent and sends the recorded hook inputs on its relay key. What the real
// serve handler does with the call (lands a patch, keeps a memory, quotes the relay's line for a shell) is the host's own and is asserted in C++.

import { test } from "node:test";
import assert from "node:assert/strict";

import { itemEvent, messageCompleted, opening, openCall, turnCompleted } from "./codex.mjs";
import { allowedWith, captureLines, refusedWith, updatedOf, withCodex } from "./rig.mjs";

const hookInputs = () => captureLines("server_hooks.ndjson");
const find = (event, tool) => hookInputs().find((one) => one.hook_event_name === event && (tool === "" || one.tool_name === tool));
const decisionOf = (printed) => printed?.hookSpecificOutput?.permissionDecision ?? "";
const print = (process, object) => process.printRaw(`${JSON.stringify(object)}\n`);
const cliRequest = (id, method, params) => ({ id, method, params });

/** The script of a call on the thread SESSION-1 that ends in the model's word, and between its start and its end the stream's report of the file change
 *  CALL-2 the call's patch lands as. */
function patchedScript() {
  const item = { type: "fileChange", id: "CALL-2", status: "inProgress" };
  return opening("SESSION-1").say(itemEvent("item/started", "SESSION-1", "TURN-1", item)).say(itemEvent("item/completed", "SESSION-1", "TURN-1", item))
    .say(messageCompleted("SESSION-1", "TURN-1", "MSG-1", "done")).say(turnCompleted("SESSION-1", "TURN-1"));
}

// A recorded hook of a call on a process that carries several calls at once reaches the serve exit and is served under the call it belongs to: the plugin
// names the call opened on the thread the hook's session names, and the call's own agent lands the patch. The stream's report of the call then pairs with
// the decision the hook drew, so the call ends with its reply.
test("CodexServed.APatchIsServedUnderTheCallItsThreadBelongsTo", () =>
  withCodex({}, async (rig) => {
    const opened = await openCall(rig, { agent: "x" }, patchedScript());
    const patch = find("PreToolUse", "apply_patch");
    assert.ok(patch);
    rig.state.verdict = allowedWith({ command: "*** Begin Patch\n*** Add File: made.txt\n+MADE\n*** End Patch\n" }, "command");
    const seen = await rig.throughTheHandler(patch);
    assert.ok(seen.served, "the patch reached no served call");
    assert.equal(seen.served.agent_name, "x", "the patch was not served under its thread's agent");
    assert.equal(seen.served.served_tool, "create_file");
    assert.equal(decisionOf(seen.answer), "allow", JSON.stringify(seen.answer));
    assert.ok(String(updatedOf(seen.answer).command).includes("made.txt"), JSON.stringify(seen.answer));
    assert.ok(await opened.replay.play(opened.process), opened.replay.why);
    const answer = (await opened.done).body;
    assert.equal(answer.error, "", `the stream's report of the served call did not pair with its decision: ${answer.error}`);
    assert.equal(answer.content, "done");
  }));

// A subagent's hook names the subagent by agent_id beside the coordinator's session; its calls are served under the call that started it, by that call's
// own agent.
test("CodexServed.ASubagentsPatchIsServedUnderItsParentsCall", () =>
  withCodex({}, async (rig) => {
    await openCall(rig, { agent: "x" }, opening("SESSION-1"));
    const patch = JSON.parse(JSON.stringify(find("PreToolUse", "apply_patch")));
    patch.tool_input.command = "*** Begin Patch\n*** Add File: other.txt\n+OTHER\n*** End Patch\n";
    patch.tool_use_id = "CALL-7";
    patch.agent_id = "AGENT-1";
    patch.agent_type = "default";
    const seen = await rig.throughTheHandler(patch);
    assert.ok(seen.served, "the subagent's patch reached no served call");
    assert.equal(seen.served.agent_name, "x", "the subagent's patch did not reach its parent's agent");
    assert.equal(seen.served.served_tool, "create_file");
    assert.equal(seen.served.call_id, "CALL-7");
    assert.equal(decisionOf(seen.answer), "allow", JSON.stringify(seen.answer));
  }));

// The CLI keeps no read state of its own: its patch tool checks the patch's context lines against the file it is given. The model reads a file through the
// shell, which stages nothing, and then sends a patch that updates it: the patch is served as an edit of the file.
test("CodexServed.AShellReadThenAnUpdatePatchIsServed", () =>
  withCodex({}, async (rig) => {
    await openCall(rig, { agent: "x" }, opening("SESSION-1"));
    const read = JSON.parse(JSON.stringify(find("PreToolUse", "Bash")));
    read.tool_input.command = "Get-Content a.txt";
    read.tool_use_id = "CALL-8";
    const shell = await rig.throughTheHandler(read);
    assert.ok(shell.served, "the shell read was not served");
    assert.equal(shell.served.form, "command");
    assert.equal(decisionOf(shell.answer), "allow", "the shell read is served as a command");
    const patch = JSON.parse(JSON.stringify(find("PreToolUse", "apply_patch")));
    patch.tool_input.command = "*** Begin Patch\n*** Update File: a.txt\n@@\n keep\n-old\n+new\n*** End Patch\n";
    patch.tool_use_id = "CALL-9";
    const seen = await rig.throughTheHandler(patch);
    assert.ok(seen.served, "the update patch reached no served call");
    assert.equal(seen.served.served_tool, "replace_text");
    assert.equal(seen.served.args.path, "a.txt");
    assert.equal(decisionOf(seen.answer), "allow", JSON.stringify(seen.answer));
  }));

// The shell is named Bash by its hook, and the call is served as a command all the same: the answer lets the tool run on the line the serve handler gave
// (the relay's run line, which the host quotes for PowerShell), in place of the command, which is never in that line.
test("CodexServed.TheShellCallNamedByItsHookNameIsServedAsACommandAndRunsOnTheVerdictsLine", () =>
  withCodex({}, async (rig) => {
    await openCall(rig, { agent: "x" }, opening("SESSION-1"));
    rig.state.verdict = allowedWith({ command: "& '/opt/bvn/bvn_relay' 'run' 'T-1' '--conf' 'bvn_relay.json'" }, "command");
    const seen = await rig.throughTheHandler(find("PreToolUse", "Bash"));
    assert.equal(seen.served.form, "command");
    assert.equal(seen.served.vendor_tool, "Bash");
    assert.equal(decisionOf(seen.answer), "allow", JSON.stringify(seen.answer));
    const line = String(updatedOf(seen.answer).command);
    assert.ok(line.startsWith("& "), line);
    assert.ok(line.includes("bvn_relay") && line.includes("run"), line);
    assert.ok(!line.includes("Set-Content"), `the command itself rides the CLI's line: ${line}`);
  }));

// A denied tool is served its own entry's refusal: the serve exit is handed the tell of that tool, with the CLI's own name for the tool, and the answer the
// hook prints carries the reason the serve handler gave.
test("CodexServed.ADeniedToolIsServedItsOwnTellAndTheReasonIsHanded", () =>
  withCodex({}, async (rig) => {
    await openCall(rig, { agent: "x" }, opening("SESSION-1"));
    const base = find("PreToolUse", "Bash");
    let count = 0;
    for (const tool of ["view_image", "tool_search", "request_user_input"]) {
      rig.state.verdict = refusedWith(`[serve.denied] ${tool}`);
      const input = { ...base, tool_name: tool, tool_input: {}, tool_use_id: `CALL-D${++count}` };
      const seen = await rig.throughTheHandler(input);
      assert.ok(seen.served, tool);
      assert.equal(seen.served.refusal, "serve.denied", `${tool}: the refusal is not the tool's own tell`);
      assert.equal(decisionOf(seen.answer), "deny", JSON.stringify(seen.answer));
      assert.ok(seen.answer.hookSpecificOutput.permissionDecisionReason.includes(tool));
    }
  }));

// The relay answers with the session's fail answer whenever it cannot reach a decision; the conf the host writes for a session of this CLI holds the exit
// code 2 with an empty stdout, which the CLI reads as a blocked call.
test("CodexServed.TheRelaysFailAnswerIsADeny", () =>
  withCodex({}, async (rig) => {
    await rig.started();
    const text = await rig.written("/bvn_relay.json");
    assert.ok(text, "the host wrote no relay conf for the session");
    const conf = JSON.parse(text);
    assert.equal(conf.fail_exit_code, 2);
    assert.equal(conf.fail_stdout, "", `the fail answer prints something: '${conf.fail_stdout}'`);
  }));
