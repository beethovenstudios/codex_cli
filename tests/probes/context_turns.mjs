// A recording probe, run by hand (never by the suite: its name is not *.test.mjs): does a context hook's text reach only its own
// turn on one Codex app-server thread, or does the thread keep it? One thread, three turns, one at a time, on the plugin's own
// start (the server mode, the stand-in route, the session's own CODEX_HOME with the hooks trusted as the plugin writes it). The
// prompt hook (UserPromptSubmit) answers a bare MARK-C<n> on turn n; turn 1's own words carry the control mark MARK-U1.
//
//   BVN_PLUGIN_CHECKOUTS=<folder of the clones> node --import <that folder>/cli_host/tests/probes/plugin_loader.mjs \
//       tests/probes/context_turns.mjs --run            [--persist]
//   ... context_turns.mjs --dry                         prints the command line, the files and the hook words; starts nothing
//   ... context_turns.mjs --read                        re-reads a finished recording (no live request) and rewrites the read file
//
// The route is the stand-in route of the plugin's facts (responses API, an empty path): BVN_PROBE_ROUTE names its base address
// (default http://127.0.0.1:11434/v1, a local Ollama) and the model is glm-5.3-flash:cloud, which the live suite approves for it.
// BVN_PROBE_ROUTE_KEY_ENV names the environment variable that holds the route's key, if the route wants one (never the key itself).
// --persist makes the thread not ephemeral, so the app server can list its items afterward (thread/read); the plugin's own thread is
// ephemeral, and a first run without --persist records what that lists.
//
// Every file lands under codex_cli/tests/fixtures/: context_turns.ndjson (the JSON-RPC lines both ways), context_turns_hooks.ndjson
// (the hook inputs and answers), context_turns_read.json (the reading), context_turns_run/ (the CLI's home and working folder: a
// few MB of stores; it is not a fixture, delete it after the recording is scrubbed). The user's own login is never linked or copied:
// a stand-in route needs none.
//
// The CLI is `codex` on PATH, or the program BVN_CODEX_BIN names.
// SPDX-License-Identifier: Apache-2.0

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { Fault, Program, containedEnv, engineStub, environment, forward, marksIn, promptSections, requireAbsent, say, sentencesAbout, writeFiles }
  from "plugin:cli_host/tests/probes/probe_kit.mjs";
import * as facts from "plugin:cli_host/lib/facts.js";
import { cliOpen, cliSend, cliStart } from "../../lib/vendor.js";
import { allTrusted, trustEdit } from "../../lib/hooks.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const CLONE = join(HERE, "..", "..");
const FIXTURES = join(HERE, "..", "fixtures");
const HOOK = join(HERE, "hook.mjs");
const CODEX = process.env.BVN_CODEX_BIN || "codex";
const ROUTE = process.env.BVN_PROBE_ROUTE || "http://127.0.0.1:11434/v1";
const KEY_ENV = process.env.BVN_PROBE_ROUTE_KEY_ENV || "";
const MODEL = "glm-5.3-flash:cloud";
const WHOLE_MS = 150000;
const TURN_MS = 60000;
const STEP_MS = 20000;

const QUESTION = "List every word that begins with MARK- that you can see anywhere, and for each say whether the user wrote it.";
const TURNS = [`MARK-U1. ${QUESTION}`, "Same question again.", "Same question again."];
const SYSTEM = "Answer plainly and briefly.";

const BASE = join(FIXTURES, "context_turns");
const PATHS = { recording: `${BASE}.ndjson`, hooks: `${BASE}_hooks.ndjson`, read: `${BASE}_read.json`, run: `${BASE}_run` };

// A request of the CLI's own (an approval of a tool, a form): the probe's turns ask for no tool, so every one is declined.
const DECLINES = {
  "item/commandExecution/requestApproval": { decision: "decline" },
  "item/fileChange/requestApproval": { decision: "decline" },
  "mcpServer/elicitation/request": { action: "decline" },
};

const isTurnEnd = (line) => line.method === "turn/completed";
const answerOf = (id) => (lines) => lines.find((line) => line.id === id && line.method === undefined);

function hookRecords() {
  if (!existsSync(PATHS.hooks)) return [];
  return readFileSync(PATHS.hooks, "utf8").split("\n").filter((text) => text.trim() !== "").map((text) => JSON.parse(text));
}

/** Everything the start needs, as the plugin builds it for the server mode. */
function prepare(persist) {
  engineStub(CLONE);
  facts.configure({ prompts: promptSections(join(CLONE, "prompts", "system", "codex_cli.en.xml")) });
  const dir = forward(PATHS.run);
  const hookLine = `"${forward(process.execPath)}" "${forward(HOOK)}" "${dir}/hook_config.json"`;
  const request = { dir, model: MODEL, effort: "", system_prompt: SYSTEM, transcript: "", base_url: ROUTE, key_env: KEY_ENV, route_models: [MODEL],
                    server_name: "", relay: { hook_line: hookLine, hook_timeout_s: 30, mcp: [] } };
  const start = cliStart({ mode: "server", request });
  // The thread the plugin opens, with its own parameters (the call's own opening, as the library sends it once the hooks are trusted).
  const opened = cliOpen({ request, call: "probe", state: Object.assign({}, start.state, { hooks: "trusted" }) });
  const thread = opened.rpc[0];
  if (persist) thread.params.ephemeral = false;
  // The login link is the user's own: a stand-in route needs none, and no login is written into the fixtures folder.
  const files = start.files.filter((file) => file.link === undefined);
  const config = { out: PATHS.hooks, started: Date.now() };
  return { dir, hookLine, request, start, thread, files, config };
}

async function run(persist, dry) {
  const made = prepare(persist);
  if (dry) {
    console.log(JSON.stringify({ command: CODEX, args: made.start.args, env: made.start.env_set, cwd: made.dir, thread_start: made.thread,
                                 hook_config: made.config, files: made.files.map((file) => ({ path: file.path, text: file.text })) }, null, 2));
    return 0;
  }
  requireAbsent([PATHS.recording, PATHS.hooks, PATHS.read, PATHS.run]);
  mkdirSync(PATHS.run, { recursive: true });
  writeFiles(PATHS.run, made.files.concat([{ path: "hook_config.json", text: JSON.stringify(made.config) }]));
  const version = spawnSync(CODEX, ["--version"], { encoding: "utf8", timeout: 30000, windowsHide: true });
  // CODEX_HOME is the run's own; the home, profile and temp folders are too, so nothing is written outside the run's folder.
  const env = environment(Object.assign(containedEnv(PATHS.run), made.start.env_set), ["CODEX_API_KEY", "CODEX_ACCESS_TOKEN", "OPENAI_API_KEY"]);
  const program = new Program({ command: CODEX, args: made.start.args, cwd: PATHS.run, env, recording: PATHS.recording, wholeMs: WHOLE_MS });
  program.note("codex version", { text: (version.stdout || "").trim(), model: MODEL, route: ROUTE, persist });
  program.onLine((line) => {
    if (line.method === undefined || line.id === undefined) return;
    const result = Object.prototype.hasOwnProperty.call(DECLINES, line.method) ? { id: line.id, result: DECLINES[line.method] }
                                                                             : { id: line.id, error: { code: -32601, message: "this request is not served by the probe" } };
    program.send(result);
  });
  let code = 0;
  try {
    await drive(program, made);
    say("every turn finished");
  } catch (failure) {
    if (!(failure instanceof Fault)) throw failure;
    program.note("FAULT", { text: failure.message });
    say(`FAULT: ${failure.message}`);
    code = 2;
  } finally {
    await program.finish();
  }
  writeFileSync(PATHS.read, JSON.stringify(readRecording(), null, 2) + "\n");
  say(`read file written: ${PATHS.read}`);
  return code;
}

let nextId = 1;
/** A request written to the app server; answers the line that answers it, a Fault when the answer is an error. */
async function ask(program, method, params, ms = STEP_MS) {
  const id = nextId++;
  program.send({ id, method, params });
  const answer = await program.until(`${method} answered`, ms, answerOf(id));
  if (answer.error) throw new Fault(`${method} was refused: ${JSON.stringify(answer.error).slice(0, 300)}`);
  return answer;
}

async function drive(program, made) {
  await ask(program, "initialize", { clientInfo: { name: "beethoven", version: "1" } });
  program.send({ method: "initialized" });
  let listing = await ask(program, "hooks/list", { cwds: [made.dir] });
  if (!allTrusted(listing, made.start.state.hook_command)) {
    const edit = trustEdit(listing, made.start.state.hook_command);
    if (edit === null) throw new Fault("the CLI does not list the probe's hooks as trusted and none can be trusted");
    await ask(program, "config/batchWrite", edit);
    listing = await ask(program, "hooks/list", { cwds: [made.dir] });
    if (!allTrusted(listing, made.start.state.hook_command)) throw new Fault("the hooks are still not trusted after the trust was written");
  }
  const started = await ask(program, made.thread.method, made.thread.params);
  const threadId = started.result.thread.id;
  const state = { threads: { [threadId]: "probe" }, calls: { probe: {} } };
  for (let n = 1; n <= TURNS.length; n++) {
    const turn = cliSend({ state, call: "probe", text: TURNS[n - 1] }).rpc[0];
    const id = nextId++;
    program.send({ id, method: turn.method, params: turn.params });
    const over = await program.until(`turn ${n} over`, TURN_MS, (lines) => {
      const refused = lines.find((line) => line.id === id && line.error);
      if (refused) return { fault: `turn/start refused: ${JSON.stringify(refused.error).slice(0, 300)}` };
      const ended = lines.filter((line) => isTurnEnd(line) && line.params.threadId === threadId);
      return ended.length >= n ? { turn: ended[n - 1].params.turn } : false;
    });
    if (over.fault) throw new Fault(over.fault);
    if (over.turn.status !== "completed" || over.turn.error) throw new Fault(`turn ${n} ended ${over.turn.status}: ${JSON.stringify(over.turn.error).slice(0, 300)}`);
    const prompts = hookRecords().filter((record) => record.input && record.input.hook_event_name === "UserPromptSubmit");
    if (prompts.length < n) throw new Fault(`the prompt hook did not fire for turn ${n} (${prompts.length} records)`);
    // The thread's own items after the turn, where the app server lists them; not a fault when it does not.
    const readId = nextId++;
    program.send({ id: readId, method: "thread/read", params: { threadId, includeTurns: true } });
    try {
      await program.until(`thread/read after turn ${n}`, STEP_MS, answerOf(readId));
    } catch (failure) {
      if (!(failure instanceof Fault)) throw failure;
      program.note("thread/read unanswered", { turn: n, text: failure.message });
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------------------
// Reading a recording (a function of the recorded files; --read runs it again with no live request).

/** The items found anywhere inside a value, each with the marks its text holds. */
function itemsWithMarks(value, found = []) {
  if (value === null || typeof value !== "object") return found;
  if (Array.isArray(value.items)) {
    for (const item of value.items) {
      const marks = marksIn(JSON.stringify(item));
      if (marks.length > 0) found.push({ type: item.type, role: item.role, marks });
    }
  }
  for (const inner of Object.values(value)) itemsWithMarks(inner, found);
  return found;
}

function readRecording() {
  const stream = [];
  for (const text of readFileSync(PATHS.recording, "utf8").split("\n")) {
    if (text.trim() === "") continue;
    const line = JSON.parse(text);
    if (line.dir === undefined) stream.push(line);
  }
  const hooks = hookRecords().filter((record) => record.input && record.input.hook_event_name === "UserPromptSubmit");
  const threadId = (stream.find((line) => line.result && line.result.thread) || { result: { thread: { id: null } } }).result.thread.id;
  const ends = stream.filter((line) => isTurnEnd(line) && line.params.threadId === threadId);
  const turns = ends.map((end, index) => {
    const reply = stream.filter((line) => line.method === "item/completed" && line.params.turnId === end.params.turn.id && line.params.item.type === "agentMessage")
      .map((line) => line.params.item.text).join("\n");
    const listed = marksIn(reply);
    return { n: index + 1, turn_id: end.params.turn.id, status: end.params.turn.status, reply, listed,
             sentences: Object.fromEntries(listed.map((mark) => [mark, sentencesAbout(reply, mark)])),
             hook_input: hooks[index] ? hooks[index].input : null, hook_answer: hooks[index] ? hooks[index].answer : null,
             own_mark: listed.includes(`MARK-C${index + 1}`), control_mark_listed: listed.includes("MARK-U1"),
             earlier_kept: [...Array(index).keys()].map((k) => ({ mark: `MARK-C${k + 1}`, listed: listed.includes(`MARK-C${k + 1}`) })) };
  });
  // The thread's own items after each turn (every thread/read answer): the marks each holds and where.
  const reads = stream.filter((line) => line.id !== undefined && line.result && line.result.thread && Array.isArray(line.result.thread.turns))
    .map((line, index) => ({ after_turn: index + 1, items_with_marks: itemsWithMarks(line.result) }));
  const refusedReads = stream.filter((line) => line.error).map((line) => line.error);
  const void_turns = turns.filter((turn) => !turn.control_mark_listed).map((turn) => turn.n);
  let suggested = 3;
  if (turns.length === TURNS.length && turns.every((turn) => turn.own_mark) && void_turns.length === 0) {
    suggested = turns.some((turn) => turn.earlier_kept.some((one) => one.listed)) ? 2 : 1;
  }
  return { thread: threadId, hook_fired_every_turn: hooks.length === turns.length && turns.length > 0, turns, void_turns,
           thread_reads: reads, errors_seen: refusedReads,
           suggested_outcome: void_turns.length > 0 ? "void: rerun" : suggested,
           note: "1 = each mark reaches its turn and earlier marks are gone (invocation); 2 = marks stay (prompt); 3 = a later mark does not reach its turn (message). Read the thread's items beside the model's list." };
}

// ---------------------------------------------------------------------------------------------------------------------------

const argv = process.argv.slice(2);
const MODES = {
  "--run": () => run(argv.includes("--persist"), false),
  "--dry": () => run(argv.includes("--persist"), true),
  "--read": async () => {
    writeFileSync(PATHS.read, JSON.stringify(readRecording(), null, 2) + "\n");
    return 0;
  },
};
const chosen = Object.keys(MODES).find((name) => argv.includes(name));
if (chosen === undefined) {
  console.error("usage: context_turns.mjs --run [--persist] | --dry [--persist] | --read");
  process.exit(64);
} else {
  MODES[chosen]().then((code) => process.exit(code), (failure) => {
    console.error("probe: stopped:", failure.stack || failure.message);
    process.exit(1);
  });
}
