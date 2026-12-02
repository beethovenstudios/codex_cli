// What the cases of this plugin share about the CLI's app-server: the recipe of a hook's trust hash, the hooks the start gives, the handshake the
// CLI answers before any call opens, and the messages and scripts of the CLI's own.
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { createHash } from "node:crypto";

import { AcpReplay } from "./acp_replay.mjs";
import { captureJson, withMethod } from "./rig.mjs";

/** The JSON text of @p value with every character past ASCII escaped, as the CLI's own recipe writes a string. */
const asciiJson = (value) => JSON.stringify(value).replace(/[\u0080-￿]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);

/** The hash the CLI computes of a hook it was given, by the recipe its own listing was checked against: the event in snake case, the matcher (left
 *  out when the group has none) and the handler, written as JSON with its keys in order, no spaces and every character past ASCII escaped, hashed with
 *  SHA-256. A timeout of 0 is the CLI's default, 600. */
export function recipeHash(snake, matcher, command, timeout) {
  const handler = `{"async":false,"command":${asciiJson(command)},"timeout":${timeout > 0 ? timeout : 600},"type":"command"}`;
  let identity = `{"event_name":${asciiJson(snake)},"hooks":[${handler}]`;
  if (typeof matcher === "string") identity += `,"matcher":${asciiJson(matcher)}`;
  identity += "}";
  return `sha256:${createHash("sha256").update(identity).digest("hex")}`;
}

/** The hook groups the plugin gives the CLI: the name in a listing, in snake case, and the matcher (null for none). */
export const HOOK_GROUPS = [
  { listed: "preToolUse", snake: "pre_tool_use", matcher: "*" },
  { listed: "postToolUse", snake: "post_tool_use", matcher: "*" },
  { listed: "userPromptSubmit", snake: "user_prompt_submit", matcher: null },
];
/** The groups the start gives the hooks of: none after a tool, since the mode takes nothing there. */
export const givenGroups = () => HOOK_GROUPS.filter((group) => group.snake !== "post_tool_use");

/** The command the first hook of @p config runs: the value of the first `command =` key after its first hook group, read as the TOML literal or
 *  basic string it is written as. Empty when the file names no hook command. */
export function hookCommand(config) {
  const group = config.indexOf("[[hooks.");
  const at = group < 0 ? -1 : config.indexOf("command = ", group);
  if (at < 0) return "";
  const from = at + "command = ".length;
  const quote = config[from];
  if (quote !== "'" && quote !== '"') return "";
  let text = "";
  for (let i = from + 1; i < config.length && config[i] !== quote; i += 1) {
    if (quote === '"' && config[i] === "\\" && i + 1 < config.length) { i += 1; text += config[i]; continue; }
    text += config[i];
  }
  return text;
}

/** The home the process was given in its environment, as the CLI keys its trust entries. */
export const homeOf = (process) => process.child.env.CODEX_HOME ?? "";

/** The CLI's answer to the request that lists hooks, for the hooks the start gave it: each group runs the command the start's configuration names, keyed as
 *  the CLI keys a hook of a configuration file under @p home, with the trust @p status. The hooks of @p foreign are listed beside them. */
export function ourListing(config, home, status, foreign = []) {
  const command = hookCommand(config);
  const file = `${home}\\config.toml`;
  const hooks = HOOK_GROUPS.map((group) => ({ key: `${file}:${group.snake}:0:0`, eventName: group.listed, handlerType: "command", matcher: group.matcher, command,
    timeoutSec: 600, source: "sessionFlags", enabled: true, isManaged: false, currentHash: recipeHash(group.snake, group.matcher, command, 600), trustStatus: status }));
  return { data: [{ cwd: "<session>", hooks: [...hooks, ...foreign], warnings: [], errors: [] }] };
}

/** The recorded listing of hooks as the CLI answered it, with its trust status set to @p status. */
export function recordedListing(status) {
  const listing = captureJson("hooks_list.json");
  assert.ok("result" in listing, "hooks_list.json holds no result");
  for (const group of listing.result.data) for (const hook of group.hooks) hook.trustStatus = status;
  return listing;
}

/** The @p nth message of @p method the library wrote, once it was. */
export async function requestLine(rig, process, method, nth = 0) {
  await rig.engine.changed(() => withMethod(process.lines(), method).length > nth, `${method} number ${nth + 1}`);
  return withMethod(process.lines(), method)[nth];
}

/** Prints the CLI's answer @p result to the library's request @p request, under the id the library gave it. */
export const printResult = (process, request, result) => process.printRaw(`${JSON.stringify({ id: request.id, result })}\n`);

/** Answers what a start asks of the CLI before it opens any call: the handshake (naming the home it runs in), the first listing of hooks with the
 *  trust @p first and, when that is not trusted, the trust edit and the second listing with the trust @p later. */
export async function answerHandshake(rig, process, index, first = "trusted", later = "trusted", reportedHome = "") {
  const home = reportedHome || homeOf(process);
  const config = await rig.config(index);
  printResult(process, await requestLine(rig, process, "initialize"), { codexHome: home });
  printResult(process, await requestLine(rig, process, "hooks/list"), ourListing(config, home, first));
  if (first === "trusted") return;
  printResult(process, await requestLine(rig, process, "config/batchWrite"), {});
  printResult(process, await requestLine(rig, process, "hooks/list", 1), ourListing(config, home, later));
}

/** A call on a plain process whose handshake is answered: answers { done, process }. */
export async function startProcess(rig, extra = {}, first = "trusted", later = "trusted") {
  const { done } = await rig.call("reply with the word ready", extra);
  const process = await rig.server(0);
  await answerHandshake(rig, process, 0, first, later);
  return { done, process };
}

// ---- messages and scripts of the CLI ----------------------------------------------------------------------------------------------------

/** A notification of the CLI's: @p method with @p params. */
export const note = (method, params) => ({ method, params });
export const turnStarted = (thread, turn) => note("turn/started", { threadId: thread, turn: { id: turn, status: "inProgress" } });
export const turnCompleted = (thread, turn, status = "completed") => note("turn/completed", { threadId: thread, turn: { id: turn, items: [], status } });
export const messageCompleted = (thread, turn, id, text) => note("item/completed", { threadId: thread, turnId: turn, item: { type: "agentMessage", id, text } });
export const itemEvent = (method, thread, turn, item) => note(method, { threadId: thread, turnId: turn, item });
/** The rate-limit snapshot the CLI sends after every model response, with the windows @p primary and @p secondary. */
export const rateLimits = (primary, secondary) => note("account/rateLimits/updated", { rateLimits: { limitId: "codex", limitName: null, primary, secondary, credits: null, planType: null } });

/**
 * A hand-made replay under construction: the steps of one process's exchange with the library, each request the library writes (a method and a
 * recorded id) followed by the answer the CLI gives, and the notifications between. One script is one AcpReplay, played in parts with playUntil.
 */
export class Script {
  constructor() { this.steps = []; this.next = 100; }
  get size() { return this.steps.length; }
  /** A request the library writes and the CLI's answer @p result to it. */
  exchange(method, result) {
    const id = this.next++;
    this.steps.push({ dir: "out", line: { id, method } }, { dir: "in", line: { id, result } });
    return this;
  }
  thread(threadId) { return this.exchange("thread/start", { thread: { id: threadId } }); }
  turn(turnId) { return this.exchange("turn/start", { turn: { id: turnId, status: "inProgress" } }); }
  /** A request the library writes and the CLI's error answer to it. */
  fail(method, code, message) {
    const id = this.next++;
    this.steps.push({ dir: "out", line: { id, method } }, { dir: "in", line: { id, error: { code, message } } });
    return this;
  }
  /** A request the library writes (a method) with no answer. */
  expect(method) { this.steps.push({ dir: "out", line: { id: this.next++, method } }); return this; }
  /** A line the CLI prints as it stands. */
  say(line) { this.steps.push({ dir: "in", line }); return this; }
  /** A whole turn of a thread: it begins, the model answers @p text, and it ends. */
  answered(threadId, turnId, text) {
    return this.say(turnStarted(threadId, turnId)).say(messageCompleted(threadId, turnId, `MSG-${turnId}`, text)).say(turnCompleted(threadId, turnId));
  }
  /** The thread exchange and the turn exchange of a call. */
  opened(threadId, turnId) { return this.thread(threadId).turn(turnId); }
  replay() { return new AcpReplay(this.steps); }
}

/** The script of a call that opens on the thread @p thread. */
export const opening = (thread = "SESSION-1") => new Script().opened(thread, "TURN-1");

/** Starts a plain call with its handshake answered and plays the first four steps of @p script: the call has its thread and the library wrote its turn.
 *  Answers { done, process, replay }. */
export async function openCall(rig, extra, script = opening()) {
  const { done, process } = await startProcess(rig, extra);
  const replay = script.replay();
  assert.ok(await replay.playUntil(process, 4), replay.why);
  return { done, process, replay, script };
}

// ---- the recorded runs of one process carrying every agent ---------------------------------------------------------------------------------

const HANDSHAKE = new Set(["initialize", "initialized", "hooks/list", "config/batchWrite"]);
const hasId = (line) => line !== null && typeof line === "object" && line.id !== undefined && line.id !== null;

/** The run @p tag of the capture @p file without the CLI's own handshake: the initialize request and its answer, the initialized notification, and every
 *  hooks/list and config/batchWrite exchange. A case that answers the library's handshake itself plays the rest. */
export function runWithoutHandshake(file, tag) {
  const run = JSON.parse(JSON.stringify(captureJson(file).runs.find((one) => one.tag === tag)));
  assert.ok(run, `${file} holds no run ${tag}`);
  const dropped = new Set();
  for (const step of run.protocol) if (step.dir === "out" && HANDSHAKE.has(step.line?.method) && hasId(step.line)) dropped.add(JSON.stringify(step.line.id));
  run.protocol = run.protocol.filter((step) => {
    if (step.dir === "out" && HANDSHAKE.has(step.line?.method)) return false;
    return !(step.dir === "in" && step.line?.method === undefined && hasId(step.line) && dropped.has(JSON.stringify(step.line.id)));
  });
  return run;
}

/** The threads of a run: the id the CLI answered with, the params of the request that made it, and the text of its first turn. */
export function threadsOf(run) {
  const threadOfRequest = new Map();
  for (const step of run.protocol) {
    const line = step.line;
    if (step.dir === "in" && line && typeof line === "object" && Number.isInteger(line.id) && line.result?.thread) threadOfRequest.set(line.id, line.result.thread.id);
  }
  const out = [];
  for (const step of run.protocol) {
    const line = step.line;
    if (step.dir !== "out" || !line || typeof line !== "object") continue;
    if (line.method === "thread/start" && Number.isInteger(line.id)) out.push({ id: threadOfRequest.get(line.id) ?? "", params: line.params, text: "" });
    else if (line.method === "turn/start") {
      for (const thread of out) if (thread.id === line.params?.threadId && thread.text === "") thread.text = String(line.params?.input?.[0]?.text ?? "");
    }
  }
  return out;
}
