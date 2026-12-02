// The one app-server process that carries every agent at once: its block of facts, the server given to a call that serves tools, the stops, the CLI's
// requests for an approval, and the tools the leading mode offers.
// SPDX-License-Identifier: Apache-2.0

import { test } from "node:test";
import assert from "node:assert/strict";

import { AcpReplay } from "./acp_replay.mjs";
import { answerHandshake, itemEvent, opening, openCall, requestLine, runWithoutHandshake, startProcess, threadsOf, turnStarted } from "./codex.mjs";
import { awaitWritten, captureJson, manifest, message, paramOf, pluginFacts, withCodex, withMethod } from "./rig.mjs";

const cliRequest = (id, method, params) => ({ id, method, params });
const print = (process, object) => process.printRaw(`${JSON.stringify(object)}\n`);

// The process block, as the captures of several agents in one Codex process decided it: the server mode starts the one process; plain calls and
// coordinators ride it; each thread sets its own model and effort, its system prompt, its folder, its MCP server and its served tools. No thread carries
// an address or a key; no thread starts subagents; and the facts name the captures the block rests on.
test("CodexCli.SharedProcessBlockCarriesWhatTheCapturesShowed", () => {
  const facts = pluginFacts();
  const block = facts.process;
  assert.ok(block, "codex_cli has no process block");
  assert.equal(block.mode, "server");
  assert.deepEqual([...block.carries].sort(), ["mcp", "server"]);
  for (const field of ["model", "effort", "system_prompt", "cwd", "mcp", "served"]) assert.ok(block.per_session.includes(field), field);
  for (const field of ["base_url", "key_env"]) assert.ok(!block.per_session.includes(field), field);
  assert.ok(!("host" in block), "no thread of this process starts subagents");
  assert.equal(manifest().capabilities.process.per, "plugin");
  assert.ok("process" in facts.sources, "sources has no 'process'");
  for (const file of ["process_coordinator_beside_plain.json", "process_coordinator_mcp.json", "process_stop_one.json"]) assert.ok(facts.sources.process.includes(file), `sources.process does not name ${file}`);
  return Promise.resolve();
});

// A plain call whose caller serves tools (a reviewer: reads, the outline, the history and done) is opened on a thread given Beethoven's server, under
// the relay's MCP command and passing the session variable on by name, as a coordinator's thread is: the tools the CLI has no tool of its own for are
// reachable as the server's tools, and are not answered "unsupported call". The thread is no coordinator's: it carries none of the coordinator's switches.
test("CodexCli.APlainCallThatServesToolsIsOpenedWithBeethovensServer", () =>
  withCodex({}, async (rig) => {
    const tools = ["read_file", "outline", "symbol_span", "search", "list_files", "history", "done"];
    const { process } = await startProcess(rig, { agent: "reviewer-agent", served_tools: tools });
    await awaitWritten(rig, process, "thread/start", 1);
    const config = withMethod(process.lines(), "thread/start")[0].params.config ?? {};
    const dir = await rig.sessionDir(0);
    const server = config.mcp_servers?.bvn;
    assert.ok(server, "a call that serves tools was given no server of Beethoven's, so its tools without a tool of the CLI's are out of reach");
    assert.deepEqual(server.args.slice(0, 3), ["mcp", "--conf", `${dir}/bvn_relay.json`]);
    assert.deepEqual(server.args.slice(3), ["--tools", tools.join(",")]);
    assert.deepEqual(server.env_vars, ["BVN_RELAY_SESSION"]);
    for (const key of ["features", "tools", "agents", "web_search"]) assert.ok(!(key in config), `a plain call's thread carries the coordinator's switch ${key}`);
  }));

// One thread's stop while another runs (process_stop_one.json): the stop interrupts the stopped call's turn alone and kills nothing; the other thread's
// turn runs on past it and ends with all its text.
test("CodexCli.SharedProcessReplayStopsOneThreadOnly", () =>
  withCodex({}, async (rig) => {
    const run = runWithoutHandshake("process_stop_one.json", "oc0_codex_c5");
    const threads = threadsOf(run);
    assert.equal(threads.length, 2);
    const replay = new AcpReplay(run.protocol);
    const first = { model: threads[0].params.model, messages: [message("system", threads[0].params.baseInstructions ?? ""), message("user", threads[0].text)] };
    const { done: a, process } = await startProcess(rig, first);
    await awaitWritten(rig, process, "thread/start", 1);
    let bDone = false;
    const b = (await rig.call(threads[1].text, { model: threads[1].params.model, messages: [message("system", threads[1].params.baseInstructions ?? ""), message("user", threads[1].text)] })).done;
    b.then(() => { bDone = true; }).catch(() => {});
    assert.ok(await replay.playUntil(process, replay.stepOf("turn/interrupt")), replay.why);
    await rig.stop(a);
    assert.ok(await replay.playUntil(process, replay.stepOf("turn/interrupt") + 1), replay.why);
    await rig.settle();
    assert.equal(bDone, false, "the other thread's turn ended with the stop");
    // The run went on to a third turn on A that this case never sends; it plays up to it.
    assert.ok(await replay.playUntil(process, replay.stepOf("turn/start", 2)), replay.why);
    const answer = (await b).body;
    assert.equal(process.child.killed, false, "the stop of one agent killed the process every agent rides");
    const interrupts = withMethod(process.lines(), "turn/interrupt");
    assert.equal(interrupts.length, 1);
    const captured = run.protocol.find((step) => step.dir === "out" && step.line?.method === "turn/interrupt").line;
    assert.deepEqual(interrupts[0].params, captured.params);
    let whole = "";
    for (const step of run.protocol) {
      const line = step.line;
      if (step.dir === "in" && line?.method === "item/completed" && line.params?.threadId === "B" && line.params.item?.type === "agentMessage") whole = line.params.item.text;
    }
    assert.notEqual(whole, "");
    assert.equal(answer.error, "", answer.error);
    assert.equal(answer.content, whole, "the other thread's turn lost its text");
  }));

// A stop of a call on the server interrupts its turn and leaves the server up; the interrupt names the thread and the turn the CLI told, and no answer is
// awaited.
test("CodexCli.AStopInterruptsTheCallsTurnAndKillsNothing", () =>
  withCodex({}, async (rig) => {
    const script = opening("THREAD-1").say(turnStarted("THREAD-1", "TURN-1"));
    const opened = await openCall(rig, {}, script);
    assert.ok(await opened.replay.play(opened.process), opened.replay.why);
    await rig.settle();
    await rig.stop(opened.done);
    const interrupt = await requestLine(rig, opened.process, "turn/interrupt");
    assert.deepEqual(interrupt.params, { threadId: "THREAD-1", turnId: "TURN-1" });
    assert.ok(!("tag" in interrupt));
    assert.equal(opened.process.child.killed, false, "the stop killed the process every agent rides");
  }));

// A stop on the one-shot mode kills the one-shot, whose process is the call's alone.
test("CodexCli.AStopKillsTheOneShot", () =>
  withCodex({ textMode: true }, async (rig) => {
    const { done } = await rig.call("reply with the word ready", {});
    const process = await rig.server(0);
    await rig.stop(done);
    await process.child.awaitStdin((one) => one.killed);
    assert.equal(process.child.killed, true, "the stopped one-shot still runs");
  }));

// A stop of a call whose thread request still waits on the hooks' trust kills nothing and writes nothing on the server mode: the one process carries every
// other agent on the CLI. The request is dropped, so the trust, once given, asks for no thread.
test("CodexCli.AStopBeforeTheThreadOrTurnIsKnownKillsNothing", () =>
  withCodex({}, async (rig) => {
    const { done } = await rig.call("reply with the word ready", {});
    const process = await rig.server(0);
    await awaitWritten(rig, process, "initialize", 1);
    const before = process.lines().length;
    await rig.stop(done);
    await rig.settle();
    assert.equal(process.child.killed, false, "a stop with nothing to interrupt kills the process every agent rides");
    assert.equal(process.lines().length, before, "a stop with nothing to interrupt wrote a line");
    await answerHandshake(rig, process, 0, "trusted", "trusted");
    await rig.settle();
    assert.deepEqual(withMethod(process.lines(), "thread/start"), [], "the stopped call's thread was asked for");
  }));

// A stop of a call whose thread the CLI has not named yet kills nothing and writes nothing; when the CLI then names the thread, the call's turn is never
// asked for.
test("CodexCli.AStopBeforeTheTurnIsKnownKillsNothing", () =>
  withCodex({}, async (rig) => {
    const { done, process } = await startProcess(rig, {});
    await awaitWritten(rig, process, "thread/start", 1);
    const before = process.lines().length;
    await rig.stop(done);
    await rig.settle();
    assert.equal(process.child.killed, false);
    assert.equal(process.lines().length, before, "a stop with no thread to interrupt wrote a line");
    const replay = opening("THREAD-1").replay();
    assert.ok(await replay.playUntil(process, 2), replay.why);
    await rig.settle();
    assert.deepEqual(withMethod(process.lines(), "turn/start"), [], "the stopped call's turn was asked for");
    assert.deepEqual(withMethod(process.lines(), "turn/interrupt"), []);
    assert.equal(process.child.killed, false);
  }));

// ---- the CLI's requests: approvals -------------------------------------------------------------------------------------------------------------

/** A call on the thread THREAD-1 whose approvals reach the serve exit under the agent tagged @p tag. */
const openPermitCall = (rig, tag = "permit-agent") => openCall(rig, { agent: tag }, opening("THREAD-1"));
/** The answer the library gave the CLI's request @p id, its result. */
async function resultTo(rig, process, id) {
  const find = () => process.lines().find((line) => line && typeof line === "object" && line.method === undefined && line.id === id);
  await rig.engine.changed(() => find() !== undefined, `the library's answer to the CLI's request ${id}`);
  return find();
}
const permits = (rig, count) => rig.engine.changed(() => rig.state.permits.length >= count, `${count} permit(s)`);

// An approval the CLI asks is a decision, not an event of the turn: it goes to Beethoven as a permission naming the call by the item the hook saw, and
// the answer is written under the request's own id once decided.
test("CodexCli.AnApprovalIsAnsweredFromTheCallsDecision", () =>
  withCodex({}, async (rig) => {
    const opened = await openPermitCall(rig);
    let ended = false;
    opened.done.then(() => { ended = true; }).catch(() => {});
    print(opened.process, cliRequest(0, "item/commandExecution/requestApproval", { threadId: "THREAD-1", turnId: "TURN-1", itemId: "CALL-1", command: "x" }));
    await permits(rig, 1);
    const asked = rig.state.permits[0];
    assert.equal(asked.agent_name, "permit-agent");
    assert.equal(asked.call_id ?? asked.request?.call_id, "CALL-1", JSON.stringify(asked));
    // A command or a file change is accepted or declined by a decision word.
    assert.deepEqual((await resultTo(rig, opened.process, 0)).result, { decision: "accept" });
    rig.state.permitVerdict = { allow: false, reason: "not this one" };
    print(opened.process, cliRequest(1, "item/commandExecution/requestApproval", { threadId: "THREAD-1", turnId: "TURN-1", itemId: "CALL-1" }));
    await permits(rig, 2);
    assert.deepEqual((await resultTo(rig, opened.process, 1)).result, { decision: "decline" });
    // A file change is the same.
    rig.state.permitVerdict = { allow: true };
    print(opened.process, cliRequest(2, "item/fileChange/requestApproval", { threadId: "THREAD-1", turnId: "TURN-1", itemId: "CALL-2" }));
    await permits(rig, 3);
    assert.equal(rig.state.permits[2].call_id ?? rig.state.permits[2].request?.call_id, "CALL-2");
    assert.deepEqual((await resultTo(rig, opened.process, 2)).result, { decision: "accept" });
    assert.equal(ended, false, "no turn end was printed, yet the call ended");
  }));

// An MCP tool's approval is a form: it names the server, not the item, so the item is the call that thread has open; it is answered with the form's own
// words.
test("CodexCli.AnMcpApprovalIsAnsweredWithTheFormsOwnWords", () =>
  withCodex({}, async (rig) => {
    const opened = await openPermitCall(rig);
    const item = { type: "mcpToolCall", id: "CALL-4", server: "mock", tool: "symbols/lookup" };
    print(opened.process, itemEvent("item/started", "THREAD-1", "TURN-1", item));
    print(opened.process, cliRequest(2, "mcpServer/elicitation/request", { threadId: "THREAD-1", turnId: "TURN-1", serverName: "mock", mode: "form" }));
    await permits(rig, 1);
    assert.equal(rig.state.permits[0].call_id ?? rig.state.permits[0].request?.call_id, "CALL-4");
    assert.deepEqual((await resultTo(rig, opened.process, 2)).result, { action: "accept" });
    rig.state.permitVerdict = { allow: false, reason: "no" };
    print(opened.process, cliRequest(3, "mcpServer/elicitation/request", { threadId: "THREAD-1", turnId: "TURN-1", serverName: "mock", mode: "form" }));
    await permits(rig, 2);
    assert.deepEqual((await resultTo(rig, opened.process, 3)).result, { action: "decline" });
  }));

// An MCP tool's approval names its server, not its item: it is paired with the item its thread has open only when that item is a call of the same
// server, and not once the item has ended. An elicitation a server raises for itself names no call, and is declined, though the serve handler would have
// allowed it.
test("CodexCli.AnMcpApprovalIsPairedOnlyWithItsOwnOpenItem", () =>
  withCodex({}, async (rig) => {
    const opened = await openPermitCall(rig);
    const item = { type: "mcpToolCall", id: "CALL-4", server: "mock", tool: "symbols/lookup" };
    print(opened.process, itemEvent("item/started", "THREAD-1", "TURN-1", item));
    print(opened.process, cliRequest(7, "mcpServer/elicitation/request", { threadId: "THREAD-1", turnId: "TURN-1", serverName: "other", mode: "form" }));
    assert.deepEqual((await resultTo(rig, opened.process, 7)).result, { action: "decline" }, "another server's elicitation borrowed the open item's call");
    print(opened.process, itemEvent("item/completed", "THREAD-1", "TURN-1", item));
    print(opened.process, cliRequest(8, "mcpServer/elicitation/request", { threadId: "THREAD-1", turnId: "TURN-1", serverName: "mock", mode: "form" }));
    assert.deepEqual((await resultTo(rig, opened.process, 8)).result, { action: "decline" }, "an elicitation after the item ended borrowed its call");
  }));

// Any other request of the CLI's is refused at once, with an error under its id, and is put to no serve handler.
test("CodexCli.ARequestThatIsNoApprovalIsRefusedAtOnce", () =>
  withCodex({}, async (rig) => {
    const opened = await openPermitCall(rig);
    print(opened.process, cliRequest(3, "item/tool/requestUserInput", { threadId: "THREAD-1" }));
    const answered = await resultTo(rig, opened.process, 3);
    assert.ok("error" in answered, JSON.stringify(answered));
    assert.deepEqual(rig.state.permits, []);
  }));

// Every tool the model of the coordinator is offered is a key of the table: the three that talk to the servers, the question tool and the image tool are
// refused or served by their form, and the writer's start, wait and the rest of the writers' tools are named by what the hook calls them. The wait, close
// and the other writers' tools carry a hook name where it differs from the name the CLI lists.
test("CodexCli.McpTableCoversTheLeadingTools", () => {
  const { tools } = pluginFacts();
  const offered = captureJson("mcp_tools.json");
  assert.ok(Array.isArray(offered));
  // The recording was made with the CLI's own subagents on; the two tools that start and wait for one are never offered to a coordinator now, so the
  // table names neither.
  for (const name of offered) {
    if (name === "spawn_agent" || name === "wait_agent") continue;
    assert.ok(name in tools, `${name} is offered to the coordinator and the table does not name it`);
  }
  assert.ok(!("spawn_agent" in tools));
  assert.ok(!("wait_agent" in tools));
  assert.equal(tools.close_agent.form, "deny");
  assert.equal(tools.close_agent.hook_name, "multi_agent_v1close_agent");
  for (const refused of ["close_agent", "send_input", "resume_agent", "view_image", "request_user_input"]) {
    assert.ok(refused in tools, refused);
    assert.equal(tools[refused].form, "deny", refused);
    assert.match(String(tools[refused].tell), /^serve\.[a-z_]+$/, refused);
  }
  return Promise.resolve();
});
