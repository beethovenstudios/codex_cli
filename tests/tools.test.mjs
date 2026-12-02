// How this CLI names the tools of Beethoven's server and its own, and how its tool table fills the call each hook input becomes.
// SPDX-License-Identifier: Apache-2.0
//
// The names are the plugin's facts (served_tool, the tools table); the calls are what the plugin's hook function and the library's own table fill from a
// hook input, compared whole, run as modules in the plugin's world.

import { test } from "node:test";
import assert from "node:assert/strict";

import { captureLines, pluginFacts, withCodex } from "./rig.mjs";
import { runVendor } from "./harness.mjs";

/** The name this CLI gives a tool of Beethoven's server: the facts' pattern over the server and the tool. */
const servedName = (tool) => pluginFacts().served_tool.name.replace("{server}", pluginFacts().mcp_server).replace("{tool}", tool);

// A refusal of a tool the agent does not offer lists the agent's own tools as Codex's session writes a tool of Beethoven's server: mcp__bvn__<tool>.
test("VendorTool.TheFactsNameAServedToolAsMcpBvnOnCodex", () => {
  assert.equal(servedName("open_wave"), "mcp__bvn__open_wave");
  assert.ok(!("wrapper" in pluginFacts().served_tool), "Codex calls the server's tools directly");
  return Promise.resolve();
});

// Codex's one edit tool, apply_patch, serves both create_file and replace_text, so it names neither: an agent offered them is told the tools of Beethoven's
// server, never apply_patch.
test("VendorTool.TheFactsGiveApplyPatchNoToolOfBeethovensOnCodex", () => {
  const { tools } = pluginFacts();
  assert.ok("apply_patch" in tools);
  assert.ok(!("tool" in tools.apply_patch) || tools.apply_patch.tool === "", "apply_patch serves two tools of Beethoven's, so it names neither");
  for (const tool of ["create_file", "replace_text"]) {
    assert.equal(servedName(tool), `mcp__bvn__${tool}`);
    assert.notEqual(servedName(tool), "apply_patch");
    assert.ok(!Object.values(tools).some((entry) => entry.tool === tool), `a native tool of this CLI is named for ${tool}`);
  }
  return Promise.resolve();
});

// Codex's shell tool serves the tool run, so a model is told shell_command for it, whether or not the agent is offered the tool; a tool no tool of its own
// serves is named by Beethoven's server's tool.
test("VendorTool.TheFactsNameCodexsShellToolForRunOnCodex", () => {
  const { tools } = pluginFacts();
  assert.equal(tools.shell_command.tool, "run");
  assert.equal(Object.keys(tools).filter((key) => tools[key].tool === "run").length, 1);
  assert.equal(servedName("open_wave"), "mcp__bvn__open_wave");
  return Promise.resolve();
});

// ---- the tool table fills the calls ------------------------------------------------------------------------------------------------

const WRITTEN = "written from the rule that fills the tool's call";
/** The call the recorded hooks' session belongs to in the cases below, and the folder that call was opened in. */
const CALL = "call-1";
const FOLDER = "/work/project";

/** The state of a served process with one plain call open: the thread the recorded hooks name (SESSION-1) is that call's, and the call keeps the folder it
 *  was opened in. */
const oneOpenCall = () => ({ mode: "server", threads: { "SESSION-1": CALL }, calls: { [CALL]: { dir: FOLDER } }, kept: {} });

/** The whole call the hook before a tool answers for @p input on that state. A plain call's hook names its call as its caller and as the call whose session
 *  it came from. */
const codexCall = (input, tool, servedTool, servedArgs, rewriteKey, args) => ({ hook: "tool", tool, mcp_server: "", served: "", served_tool: servedTool, served_args: servedArgs,
  rewrite_key: rewriteKey, args, spawn: "", call_id: input.tool_use_id, caller: CALL, session_call: CALL });
/** A hook input before the tool @p tool with the arguments @p args, in the folder @p cwd, written here because no recording holds such an input. */
const writtenHook = (tool, args, cwd) => ({ session_id: "SESSION-1", cwd, hook_event_name: "PreToolUse", tool_name: tool, tool_input: args, tool_use_id: "CALL-WRITTEN" });

/** The tools Beethoven serves for this CLI, as hook inputs and the calls they become: the shell command and the patch of the recorded served run, a
 *  command in another folder, a patch that is refused, and a tool of an MCP server. What the hook knows beside a tool's arguments rides with each case. */
function filledCalls() {
  const cases = [];
  const add = (source, input, call, byTable = true) => {
    assert.ok(input && typeof input === "object", `${source} holds no such hook input`);
    cases.push({ source, tool: input.tool_name, args: input.tool_input ?? {}, input, call, known: { cwd: input.cwd ?? "", folder: FOLDER }, byTable });
    return cases.at(-1);
  };
  const file = "server_hooks.ndjson";
  const recorded = captureLines(file);
  const first = (event, tool) => recorded.find((one) => one.hook_event_name === event && one.tool_name === tool);
  // The shell is named Bash by the hook: its command is the line, and the folder is the one the hook's own input names.
  const shell = first("PreToolUse", "Bash");
  add(file, shell, codexCall(shell, "Bash", "run", { line: shell.tool_input.command, cwd: shell.cwd }, "command", shell.tool_input));
  const elsewhere = writtenHook("Bash", { command: "git status" }, "C:/elsewhere");
  add(WRITTEN, elsewhere, codexCall(elsewhere, "Bash", "run", { line: "git status", cwd: "C:/elsewhere" }, "command", { command: "git status" }));
  // A patch that adds one file is a file created with that text. The call's own arguments keep the patch twice (the rewrite replaces the first with the
  // staged path) beside the folder the call was opened in.
  const patch = first("PreToolUse", "apply_patch");
  const patchText = patch.tool_input.command;
  add(file, patch, codexCall(patch, "apply_patch", "create_file", { path: "made.txt", text: "MADE\n" }, "command", { command: patchText, original: patchText, folder: FOLDER }));
  // A patch that is not one added file or one hunk of one file is refused, and nothing of it is served.
  const deleting = { command: "*** Begin Patch\n*** Delete File: gone.txt\n*** End Patch\n" };
  const refused = writtenHook("apply_patch", deleting, "C:/elsewhere");
  add(WRITTEN, refused, { ...codexCall(refused, "apply_patch", "", {}, "", deleting), refusal: "serve.denied" });
  // A tool of an MCP server is named by the server, so no entry of the table fills it: the hook reads the name and decides the call as the table's one MCP
  // entry.
  const lookup = first("PreToolUse", "mcp__mock__symbols_lookup");
  add(file, lookup, { ...codexCall(lookup, "mcp_tool", "", {}, "", lookup.tool_input), mcp_server: "mock", served: "symbols_lookup" }, false);
  return cases;
}

// Every tool Beethoven serves for this CLI becomes, through the plugin's own hook, exactly the call its case holds: the served tool, each served argument,
// the argument a rewrite replaces, the call's own arguments, a refusal, and for a tool of an MCP server the server and its tool. The whole call is compared,
// so a member the hook adds or drops fails.
test("CodexCli.EveryServedToolFillsTheCallItsFunctionFilled", () =>
  withCodex({}, async ({ engine }) => {
    const all = filledCalls();
    const said = await runVendor(engine, `import * as hostFacts from "plugin:cli_host/lib/facts.js";
hostFacts.bindVendor(v);
const facts = ${JSON.stringify(pluginFacts())}; const state = ${JSON.stringify(oneOpenCall())}; const inputs = ${JSON.stringify(all.map((one) => one.input))};
globalThis.bvnCase = JSON.stringify(inputs.map((input) => { try { return { call: v.cliHook({ state, input, facts, shell: "" }).call }; } catch (thrown) { return { failure: String(thrown) }; } }));`);
    all.forEach((one, at) => {
      assert.equal(said[at].failure, undefined, `${one.source}: ${one.tool}: ${said[at].failure}`);
      assert.deepEqual(said[at].call, one.call, `${one.source}: ${one.tool}`);
    });
  }));

// The committed tool table says the same by itself: the shared library, given a tool, its arguments, the table and what the hook knows (the folder its
// input names, the folder its call was opened in), fills the served tool, the served arguments, the rewrite member and the refusal of every case, with
// nothing of the plugin's hook between them.
test("CodexCli.TheTableAloneFillsEveryServedTool", () =>
  withCodex({}, async ({ engine }) => {
    const all = filledCalls().filter((one) => one.byTable);
    const said = await runVendor(engine, `import { callOf } from "plugin:cli_host/lib/tools.js";
import * as hostFacts from "plugin:cli_host/lib/facts.js";
hostFacts.bindVendor(v);
const facts = ${JSON.stringify(pluginFacts())}; const cases = ${JSON.stringify(all.map((one) => ({ tool: one.tool, args: one.args, known: one.known })))};
globalThis.bvnCase = JSON.stringify(cases.map((one) => callOf(one.tool, one.args, facts, one.known)));`);
    all.forEach((one, at) => {
      const filled = said[at];
      assert.ok(filled, `${one.source}: ${one.tool} is no call of the table`);
      assert.equal(filled.served_tool, one.call.served_tool, `${one.source}: ${one.tool}`);
      assert.deepEqual(filled.served_args, one.call.served_args, `${one.source}: ${one.tool}`);
      assert.equal(filled.rewrite_key, one.call.rewrite_key, `${one.source}: ${one.tool}`);
      assert.equal(filled.spawn ?? "", one.call.spawn ?? "", `${one.source}: ${one.tool}`);
      assert.equal(filled.refusal ?? "", one.call.refusal ?? "", `${one.source}: ${one.tool}`);
    });
  }));
