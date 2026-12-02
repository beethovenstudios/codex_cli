// The rig of this plugin's cases: the plugin loaded on the cli_host library (loadProduct), the processes it spawns, the serve exit answered
// as the case says, the login console played by hand, the recorded captures, and the helpers every case file shares.
// SPDX-License-Identifier: Apache-2.0
//
// A process of a call is one the engine spawns in the mode `start`; a short command is one in the mode `run`. The clock moves only by
// `engine.advance`. Nothing waits on real time: every wait is an event the case names.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { facts as pluginFacts, loadProduct, manifest, pluginDir, server, turn } from "./cli_server.mjs";
import { AcpReplay, readCapture } from "./acp_replay.mjs";

export { manifest, pluginDir, pluginFacts };

/** The id of the plugin, the model the recorded runs ran on, and the two models of the captures of several agents in one process. */
export const ID = "codex_cli";


/** The committed text of a file of the plugin, and the same parsed. */
export const pluginText = (relative) => readFileSync(join(pluginDir, relative), "utf8");
export const pluginJson = (relative) => JSON.parse(pluginText(relative));

/** The facts with the one-shot text mode proven, the server mode not, and no shared process: a plain call takes the text mode. */
export function textModeOnly(facts) {
  facts.modes.text.served = "proven";
  facts.modes.server.served = "unproven";
  delete facts.process;
}

/** The text of the capture @p file, and its lines parsed (one JSON object a line). */
export const captureText = (file) => readCapture(ID, file);
export function captureLines(file) {
  const lines = captureText(file).split(/\r?\n/).filter((line) => line.trim() !== "").map((line) => JSON.parse(line));
  assert.ok(lines.length > 0, `no recorded lines in ${file}`);
  return lines;
}
/** The recorded lines of @p file as the text the CLI printed, one per entry. */
export const captureTexts = (file) => captureText(file).split(/\r?\n/).filter((line) => line.trim() !== "");
/** The replay of the older tagged recording @p file (server.ndjson, mcp.ndjson, ...). */
export const recordedReplay = (file) => AcpReplay.ofNdjson(captureText(file));
/** A JSON capture of a whole run, parsed. */
export const captureJson = (file) => JSON.parse(captureText(file));

/** The @p nth recorded hook input of the tool @p tool, or undefined. */
export function findInput(inputs, tool, nth = 0) {
  let left = nth;
  for (const input of inputs) {
    if (input.toolName !== tool) continue;
    if (left === 0) return input;
    left -= 1;
  }
  return undefined;
}

/** The input of a hook for tool @p tool with the input @p toolInput, made from the recorded @p base input. */
export function madeInput(base, tool, toolInput, toolUseId) {
  return { ...base, toolName: tool, tool_name: tool, toolInput, tool_input: toolInput, toolUseId, tool_use_id: toolUseId };
}

/** The input of the hook the CLI runs when a subagent starts, in the session that started it. */
export const subagentStartInput = () => ({
  hookEventName: "subagent_start", sessionId: "SESSION-1", cwd: "<session>", workspaceRoot: "<workspace>/", permissionMode: "default",
  subagentId: "SUBAGENT-1", subagentType: "explore", description: "Use the read_file tool on notes.txt and report the word in it.",
  hook_event_name: "SubagentStart", session_id: "SESSION-1", permission_mode: "default",
});

/** The lines of the section @p header of a config file, comments and blank lines dropped (the @p nth section of that header). */
export function sectionOf(config, header, nth = 0) {
  const body = [];
  let seen = 0;
  let inside = false;
  for (const line of config.split(/\r?\n/)) {
    if (line === "" || line.startsWith("#")) continue;
    if (line.startsWith("[")) { inside = line === header && seen++ === nth; continue; }
    if (inside) body.push(line);
  }
  return body;
}
/** How many times the header @p header stands in a config file. */
export const headerCount = (config, header) => config.split(/\r?\n/).filter((line) => line === header).length;
/** The value of the key @p key in the lines of one section: the text after "key = ", empty when the key is absent. */
export function valueOf(section, key) {
  const prefix = `${key} = `;
  const found = section.find((line) => line.startsWith(prefix));
  return found === undefined ? "" : found.slice(prefix.length);
}
/** The lines of a config file before its first header (its top-level keys), comments dropped. */
export function topLevelOf(config) {
  const body = [];
  for (const line of config.split(/\r?\n/)) {
    if (line.startsWith("[")) break;
    if (line !== "" && !line.startsWith("#")) body.push(line);
  }
  return body;
}

/** A message of an ask. */
export const message = (role, content, segments = []) => ({ role, content, text: content, segments });

/** The verdict that refuses a call with @p reason (and Beethoven's result @p answer, when given). */
export const refusedWith = (reason, answer = "") => ({ allow: false, reason, answer });
/** The verdict that allows a call and rewrites it to @p args, the rewrite replacing @p rewriteKey. */
export const allowedWith = (args, rewriteKey) => ({ allow: true, args, rewrite_key: rewriteKey });

/** Whether the hook's answer lets the tool run. */
export const allows = (printed) => printed?.hookSpecificOutput?.permissionDecision === "allow";
/** The input a hook's answer tells the tool to run on. */
export const updatedOf = (printed) => printed?.hookSpecificOutput?.updatedInput ?? {};

/** The lines of @p lines whose method is @p method, in order. */
export const withMethod = (lines, method) => lines.filter((line) => line && typeof line === "object" && line.method === method);
/** The text member @p key of a message's params, empty when it has none. */
export const paramOf = (message_, key) => (typeof message_?.params?.[key] === "string" ? message_.params[key] : "");
/** The text of a prompt request's first block, empty when it has none. */
export const promptTextOf = (message_) => (Array.isArray(message_?.params?.prompt) && message_.params.prompt.length > 0 ? String(message_.params.prompt[0].text ?? "") : "");
/** The place among @p lines of the first message of @p method to the session @p session, or the number of lines. */
export function placeOf(lines, method, session) {
  const at = lines.findIndex((line) => line?.method === method && paramOf(line, "sessionId") === session);
  return at < 0 ? lines.length : at;
}

/** Waits until the library has written @p count messages of @p method to @p process. */
export const awaitWritten = (rig, process, method, count) =>
  rig.engine.changed(() => withMethod(process.lines(), method).length >= count, `${count} ${method} message(s)`);

/** The library's answer to the CLI's own request @p id (a line with that id and no method). */
export async function answerTo(rig, process, id) {
  const find = () => process.lines().find((line) => line && typeof line === "object" && line.method === undefined && line.id === id);
  await rig.engine.changed(() => find() !== undefined, `the library's answer to the CLI's request ${id}`);
  return find();
}

/** The steps of a hand-made replay up to the answer of the first session: the initialize and the authenticate, each with its answer, and a
 *  session/new answered with the session @p session on the model @p model. */
export const openingSteps = (session, model) => [
  { dir: "out", line: { jsonrpc: "2.0", id: 1, method: "initialize" } },
  { dir: "in", line: { jsonrpc: "2.0", id: 1, result: { protocolVersion: 1 } } },
  { dir: "out", line: { jsonrpc: "2.0", id: 2, method: "authenticate" } },
  { dir: "in", line: { jsonrpc: "2.0", id: 2, result: {} } },
  { dir: "out", line: { jsonrpc: "2.0", id: 3, method: "session/new" } },
  { dir: "in", line: { jsonrpc: "2.0", id: 3, result: { sessionId: session, models: { currentModelId: model } } } },
];
/** A hand-made step: the request the library writes (a method and the recorded id), and the answer the CLI gives it. */
export const stepOut = (id, method) => ({ dir: "out", line: { jsonrpc: "2.0", id, method } });
export const stepInResult = (id, result) => ({ dir: "in", line: { jsonrpc: "2.0", id, result } });
/** A session/update of @p session carrying @p update, as the CLI prints it. */
export const stepUpdate = (session, update) => ({ dir: "in", line: { jsonrpc: "2.0", method: "session/update", params: { sessionId: session, update } } });
/** A chunk of the reply of the session @p session. */
export const stepChunk = (session, text) => stepUpdate(session, { sessionUpdate: "agent_message_chunk", content: { type: "text", text } });
/** The line of a thought chunk of @p session. */
export const thoughtLine = (session, text) => ({ jsonrpc: "2.0", method: "session/update", params: { sessionId: session, update: { sessionUpdate: "agent_thought_chunk", content: { type: "text", text } } } });

/** The recorded text of a server recording with a thought chunk inserted as the fourth line: the replay of it. */
export function replayWithThought() {
  const lines = captureTexts("server.ndjson");
  assert.ok(lines.length >= 4);
  lines.splice(3, 0, JSON.stringify(thoughtLine("SESSION-1", "hmm")));
  return AcpReplay.ofNdjson(`${lines.join("\n")}\n`);
}

/**
 * An engine with the plugin loaded (options: edit (the facts), settings, librarySettings, home, variables, programs, textMode: the facts with
 * the text mode proven); @p body gets the rig:
 *   call(text, extra)       posts a call (extra: the turn's params, agent: the name of the agent it is offered to, system, key, segments);
 *                           answers { done } whose `done` is the post's promise
 *   server(i)               the made-up server of the i-th process of a call (waits for it)
 *   hookOf(input, key)      the hook's input on relay key number @p key, as the CLI's hook command sends it; the printed answer, parsed
 *   throughTheHandler(...)  the same, with { served, answer }: the call the serve exit was handed for it
 *   written(suffix, nth)    the text of the file the plugin wrote at a path ending @p suffix
 *   sessionDir(i)           the folder the i-th start wrote into
 *   state                   { verdict, permitVerdict, serves, permits, opens, spawns, dones } the serve exit saw
 */
export async function withCodex(options, body) {
  const { edit, textMode, ...rest } = options;
  const vendor = await loadProduct({
    ...rest,
    edit: textMode || edit ? (facts) => { if (textMode) textModeOnly(facts); if (edit) edit(facts); } : undefined,
  });
  const { engine } = vendor;
  // The routes of the user's routes list are told to the library as the registry tells the routes it registered.
  const listed = Array.isArray(options.settings?.routes) ? options.settings.routes : [];
  if (listed.length > 0) {
    await engine.registered(listed.map((one) => ({ register: one.register, key: `plugin:${vendor.id}/${one.register}`, model: one.model, base_url: one.base_url ?? "",
      key_env: one.api_key_env ?? "", key_id: one.api_key ?? "", effort: one.effort ?? "" })));
  }
  const started = [];
  const runs = [];
  const servers = [];
  engine.onExit("spawn", (child, frame) => {
    started.push(child);
    (frame.mode === "run" ? runs : servers).push(child);
    // A child the library kills ends with its kill, unless the case says it outlives it (child.ignoreKill).
    child.awaitStdin((one) => one.killed).then(() => { if (!child.ignoreKill && !child.exited) child.exit(0); }, () => {});
    engine.poke();
  });
  const state = { verdict: { allow: true }, permitVerdict: { allow: true }, serves: [], permits: [], opens: [], spawns: [], dones: [], served: [] };
  engine.onExit("serve", (frame) => {
    switch (frame.op) {
      case "open_key":
        state.opens.push(frame);
        return { ok: true, stage_root: `/ram/served/${frame.key}/project`, working_dir: "Your project is your working directory.", server_name: "bvn", served: options.served ?? [] };
      case "serve":
        state.serves.push(frame);
        engine.poke();
        return typeof state.verdict === "function" ? state.verdict(frame) : state.verdict;
      case "permit":
        state.permits.push(frame);
        engine.poke();
        return typeof state.permitVerdict === "function" ? state.permitVerdict(frame) : state.permitVerdict;
      case "spawn":
        state.spawns.push(frame);
        engine.poke();
        return { allow: true };
      case "done":
        state.dones.push(frame);
        engine.poke();
        return {};
      case "bind":
        return { ok: true };
      default:
        return {};
    }
  });
  const consoles = { opened: [], windows: [], closed: 0, early: 0 };
  engine.onExit("console", (frame) => {
    if (frame.op === "start") {
      consoles.opened.push({ program: frame.program, args: frame.args });
      engine.poke();
      return { ok: true };
    }
    if (consoles.early > 0) { consoles.early -= 1; return {}; }
    return new Promise((resolve) => { consoles.windows.push(resolve); });
  });
  const tokens = new Map();
  const rig = {
    engine, vendor, runs, servers, started, consoles, state,
    id: vendor.id,
    /** Posts one call. Answers { done } once the call is posted: `done` is the promise of its answer (the body of the answer carries the
     *  reply and its tokens; a failure arrives in it, not as a rejection). */
    async call(text, extra = {}) {
      const { agent, system, segments, earlier, key, ...params } = extra;
      let token;
      if (agent !== undefined) {
        if (!tokens.has(agent)) tokens.set(agent, (await engine.agent(agent)).token);
        token = tokens.get(agent);
      }
      const messages = [...(system === undefined ? [] : [message("system", system)]), ...(earlier ?? []), message("user", text, segments ?? [])];
      const done = engine.post(turn(vendor, text, { model: "gpt-5.5", messages, ...params }), token, key);
      done.catch(() => {});
      return { done };
    },
    /** Stops the call @p done: the run mode cancels the turn's own ask, so the stopped call's answer is never read. */
    async stop(done) { engine.stop_turn(await done.asked).catch(() => {}); },
    /** The process of a call number @p index (waits for it); a made-up server. */
    async server(index = 0) {
      await engine.changed(() => servers.length > index, `process ${index} of a call`);
      return server(servers[index]);
    },
    /** Posts a call and answers its first process. */
    async started(text = "reply with the word ready", extra = {}) {
      const { done } = await rig.call(text, extra);
      return { done, process: await rig.server(0) };
    },
    /** The folder the i-th start wrote its home into (the folder its codex_home is below); undefined before. */
    async sessionDir(index = 0) {
      // The home is written with the start (a file of the session beside it): the configuration file when the start has one, else the auth link or the
      // system prompt a one-shot call writes.
      const folders = new Set();
      for (const path of (await engine.folderLog()).writes) {
        for (const tail of ["/.bvn/codex_home/config.toml", "/system.md"]) if (path.endsWith(tail)) folders.add(path.slice(0, -tail.length));
      }
      return [...folders][index];
    },
    /** The text of the file the plugin wrote at a path ending @p suffix (the @p nth from 0); undefined when none. */
    async written(suffix, nth = 0) {
      const writes = (await engine.folderLog()).writes.filter((path) => path.endsWith(suffix));
      return writes[nth] === undefined ? undefined : (await engine.folderRead(writes[nth])).text;
    },
    /** The home's config file the i-th start wrote. */
    async config(index = 0) {
      const text = await rig.written("/.bvn/codex_home/config.toml", index);
      assert.ok(text, "the start wrote no config file");
      return text;
    },
    /** The hook's input @p input on relay key number @p key (from 0), as the CLI's hook command sends it; the printed answer, parsed (the
     *  text itself when it is not JSON). */
    async hookOf(input, key = 0) {
      const answer = await engine.hook(`run-key-${key + 1}`, typeof input === "string" ? input : JSON.stringify(input));
      try { return JSON.parse(answer.out); } catch { return answer.out; }
    },
    /** The raw answer of the hook (the engine's: its out and its code). */
    hookRaw: (input, key = 0) => engine.hook(`run-key-${key + 1}`, typeof input === "string" ? input : JSON.stringify(input)),
    /** Sends @p input as hookOf does and answers { served, answer }: the call the serve exit was handed for it (none when it was answered
     *  without one) and the printed answer. */
    async throughTheHandler(input, key = 0) {
      const before = state.serves.length;
      const answer = await rig.hookOf(input, key);
      return { served: state.serves.length > before ? state.serves[before] : undefined, answer };
    },
    /** A barrier on the plugin's lane: everything queued for it before the ask is done when it answers. */
    settle: () => engine.ask("account", "status", {}),
    /** The routes the plugin brings now. */
    routes: async () => (await engine.routes(5000)).body.routes,
    awaitOpened: (count) => engine.changed(() => consoles.opened.length >= count, `${count} console(s) opened`),
    closeWindow() {
      consoles.closed += 1;
      const waiting = consoles.windows.splice(0);
      if (waiting.length === 0) consoles.early += 1;
      for (const one of waiting) one({});
    },
    /** The usage records of the engine that carry tokens (the plan-limit reports are left out). */
    usageOf: () => engine.usage.filter((one) => !one.limits),
  };
  try {
    await body(rig);
  } finally {
    engine.stop();
  }
}

/**
 * Opens a plain call whose recorded session is open: posts @p text on the agent @p agent, waits for its process and plays @p recording up to
 * the session's answer. Answers { done, process, replay } with the recording's folder mark <session> rewritten to the call's own folder.
 */
export async function openCall(rig, { text = "reply with the word ready", agent, recording = "server.ndjson", extra = {} } = {}) {
  const { done } = await rig.call(text, { ...(agent === undefined ? {} : { agent }), ...extra });
  const process = await rig.server(0);
  const replay = recordedReplay(recording);
  assert.ok(await replay.playUntil(process, replay.stepOf("session/new") + 2), replay.why);
  await process.awaitLines(4);
  replay.withFolder("<session>", (await rig.sessionDir(0)) ?? "/ram/session");
  return { done, process, replay };
}

/** Plays a one-shot call to its end: the hook inputs @p hooks are sent as the CLI's hook command sends them, the recorded lines are printed as
 *  the CLI printed them, and the process exits. */
export async function runText(rig, process, lines, hooks = []) {
  for (const input of hooks) await rig.hookOf(input);
  for (const line of lines) process.printRaw(`${line}\n`);
  process.exit(0);
}

/** The reply of a call, once it ended: the body of the post's answer. */
export async function replyOf(done) {
  const answer = await done;
  return answer.body ?? answer;
}

/** The WARN lines of @p logged that hold @p text. */
export const warned = (logged, text) => logged.filter((line) => line.includes("[WARN ") && line.includes(text)).length;

/** The relay's words for a hook of the process whose folder is @p dir, as the relay service writes them. */
export const relayWords = (dir, mode) => ["/opt/bvn/bvn_relay", mode, "--conf", `${dir}/bvn_relay.json`];
