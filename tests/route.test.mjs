// What a route brings to the CLI (its server and model catalog in the session's home), the notice and its switches, the usage and plan limits of a
// turn, the context the prompt hook carries, and the transcript a thread is opened with.
// SPDX-License-Identifier: Apache-2.0

import { test } from "node:test";
import assert from "node:assert/strict";

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { Script, opening, openCall, rateLimits, requestLine, startProcess } from "./codex.mjs";
import { ID, awaitWritten, captureTexts, message, pluginDir, pluginFacts, pluginText, withCodex } from "./rig.mjs";

/** The key of the notice the plugin's section shows: the section is pushed with the first status answer, and the notice is its Note `notice`. */
async function sectionNoticeKey(engine) {
  const frame = await engine.section();
  const found = [];
  const walk = (node) => {
    if (node && typeof node === "object") {
      if (node.id === "notice") found.push(node.words?.key);
      for (const child of node.children ?? []) walk(child);
    }
  };
  walk(frame?.tree ?? frame);
  return found[0];
}


const MODEL = "gpt-5.5";
const BASE_INSTRUCTIONS = "You are a coding agent.";
const B = String.fromCharCode(92);

/** The params of a call on a route that brings a server of its own and a key variable of its own. */
const routedTurn = () => ({ base_url: "http://127.0.0.1:11434/v1", api_key_env: "BVN_CODEX_KEY", has_key: true, key: "route-key-0001" });
/** The values of every `-c key=value` pair of @p args whose key is @p key. */
const configValues = (args, key) => args.flatMap((arg, at) => (arg === "-c" && String(args[at + 1]).startsWith(`${key}=`) ? [args[at + 1].slice(key.length + 1)] : []));

/** The catalog entry the start of process @p index wrote for the model @p model; undefined when none was written. */
async function catalogEntry(rig, index, model) {
  const text = await rig.written("/.bvn/codex_home/models.json", index);
  const catalog = text === undefined ? undefined : JSON.parse(text);
  return catalog?.models?.find((entry) => entry.slug === model);
}

/** A route brings its own server: the provider and the model catalog are written into the session's home and the call runs on them. */
async function expectARouteBringsItsServerAndCatalog(textMode) {
  await withCodex({ textMode }, async (rig) => {
    await rig.call("reply with the word ready", routedTurn());
    const process = await rig.server(0);
    const config = await rig.config(0);
    assert.ok(config.includes('model_provider = "bvn"'), config);
    assert.ok(config.includes("[model_providers.bvn]"), config);
    assert.ok(config.includes("base_url = 'http://127.0.0.1:11434/v1'"), config);
    assert.ok(config.includes("env_key = 'BVN_ROUTE_KEY'"), config);
    assert.ok(config.includes('wire_api = "responses"'), config);
    const dir = await rig.sessionDir(0);
    assert.ok(config.includes(`model_catalog_json = '${dir.replaceAll("/", B)}${B}.bvn${B}codex_home${B}models.json'`), config);
    // The key itself is the host's to set in the environment; the plugin writes its name only.
    assert.equal(process.child.env.BVN_ROUTE_KEY, "route-key-0001");
    for (const path of (await rig.engine.folderLog()).writes) {
      assert.ok(!(await rig.engine.folderRead(path)).text.includes("route-key-0001"), `the key is written in ${path}`);
    }
    // The catalog names the route's model, with the patch tool and the context the CLI needs to run on it.
    const entry = await catalogEntry(rig, 0, MODEL);
    assert.ok(entry, "the catalog holds no entry for the route's model");
    assert.equal(entry.apply_patch_tool_type, "freeform");
    assert.ok(entry.context_window > 0);
  });
}

// A route brings its own server on the server mode.
test("CodexCli.ARouteBringsItsServerAndCatalog", () => expectARouteBringsItsServerAndCatalog(false));
// A route brings its own server on the one-shot mode.
test("CodexCli.ARouteBringsItsServerAndCatalogOnTheTextMode", () => expectARouteBringsItsServerAndCatalog(true));

// With no route, the CLI has only what its own home holds, which is nothing: no provider is written.
test("CodexCli.ARouteBringsItsServerAndCatalogWithNoRouteWritesNoProvider", () =>
  withCodex({ textMode: true }, async (rig) => {
    await rig.started();
    for (const path of (await rig.engine.folderLog()).writes) assert.ok(!(await rig.engine.folderRead(path)).text.includes("model_provider"), path);
  }));

// The model catalog written for a route's model lists every effort the facts let a call ask for, so an effort the facts admit is never one the CLI
// refuses for a model it was told of.
test("CodexCli.TheCatalogOffersEveryEffortTheManifestTakes", () =>
  withCodex({}, async (rig) => {
    await rig.call("reply with the word ready", routedTurn());
    await rig.server(0);
    const entry = await catalogEntry(rig, 0, MODEL);
    assert.ok(entry);
    assert.deepEqual(entry.supported_reasoning_levels.map((level) => level.effort), pluginFacts().effort.values);
  }));

// The words the CLI is given as its base instructions are the plugin's prompt section, and reach the catalog entry exactly as they always did, the
// template adding the CLI's own personality syntax after them.
test("CodexCli.TheBaseInstructionsReachTheCliUnchanged", () =>
  withCodex({}, async (rig) => {
    const prompts = pluginText("prompts/system/codex_cli.en.xml");
    assert.ok(prompts.includes("codex_cli.base_instructions"), "the prompt file holds no such section");
    assert.ok(prompts.includes(BASE_INSTRUCTIONS));
    await rig.call("reply with the word ready", routedTurn());
    await rig.server(0);
    const entry = await catalogEntry(rig, 0, MODEL);
    assert.ok(entry);
    assert.equal(entry.base_instructions, BASE_INSTRUCTIONS);
    assert.equal(entry.model_messages.instructions_template, `${BASE_INSTRUCTIONS}\n\n{{ personality }}`);
  }));

// A route served at an address the CLI can call natively offers the import, and what it would write is a native endpoint file that speaks the responses
// style at the route's address.
test("CodexCli.AnImportedRouteSpeaksResponsesAtItsAddress", () =>
  withCodex({ settings: { routes: [{ register: "codex-near", model: MODEL, base_url: "http://127.0.0.1:11434/v1", api_key_env: "BVN_CODEX_NEAR_KEY" }] } }, async (rig) => {
    const route = (await rig.routes()).find((one) => one.register === "codex-near");
    assert.ok(route, "the list entry brought no route");
    assert.equal(route.offers_import, true);
    assert.equal(route.api_key_env, "BVN_CODEX_NEAR_KEY");
    const target = (await rig.engine.ask("account", "import_target", { register: "codex-near" })).body;
    assert.equal(target.api_style, "responses");
    assert.equal(target.endpoint, "http://127.0.0.1:11434/v1/responses");
  }));

// The sentence the Endpoints panel shows about what the CLI keeps: in the session's own home it writes sqlite stores, its skills and a trust entry on
// every run, about 10 MB, and they go with the session's folder; the network side work the CLI would do on its own is off, so the model's server is the
// only address a run reaches. The account hands it to the panel.
test("CodexCli.ItsFactsDeclareTheirNotice", () =>
  withCodex({}, async ({ engine }) => {
    assert.equal(pluginFacts().notice, true);
    const key = `web_${ID}__notice`;
    const packs = readdirSync(join(pluginDir, "localization")).map((lang) => [lang, JSON.parse(readFileSync(join(pluginDir, "localization", lang, "web.json"), "utf8")).web?.[key]]);
    for (const [lang, text] of packs) assert.equal(typeof text, "string", `${lang} pack holds no notice`);
    const english = packs.find(([lang]) => lang === "en")[1];
    for (const part of ["sqlite", "10 MB", "removed with the session", "model's server"]) assert.ok(english.includes(part), english);
    await engine.ask("account", "status", {});
    assert.equal(await sectionNoticeKey(engine), key, "the section is not given the plugin's notice key");
  }));

/** The switches the notice promises are in the arguments of the start of a mode. */
async function expectTheNoticesSwitches(textMode) {
  await withCodex({ textMode }, async (rig) => {
    const { process } = await rig.started();
    const args = process.child.argv;
    for (const key of ["features.plugins", "features.apps", "analytics.enabled", "check_for_update_on_startup"]) assert.deepEqual(configValues(args, key), ["false"], key);
  });
}

// The switches the notice promises are in the arguments of the server mode.
test("CodexCli.TheNoticesSwitchesAreInTheServerModesArguments", () => expectTheNoticesSwitches(false));
// The switches the notice promises are in the arguments of the one-shot mode.
test("CodexCli.TheNoticesSwitchesAreInTheTextModesArguments", () => expectTheNoticesSwitches(true));

// ---- usage, limits and the turn's context ------------------------------------------------------------------------------------------------------

/** The answer body of a one-shot call played with the recorded lines of @p file. */
async function textBody(file) {
  let body;
  await withCodex({ textMode: true }, async (rig) => {
    const { done } = await rig.call("reply with the word ready", {});
    const process = await rig.server(0);
    for (const line of captureTexts(file)) process.printRaw(`${line}\n`);
    process.exit(0);
    body = (await done).body;
  });
  return body;
}

// A turn's usage is the turn's own. On the one-shot mode the CLI reports it once, when the turn completes. Input counts every input token charged for,
// cached or not. The CLI reports no cost, so none is claimed.
test("CodexCli.UsageIsTheTurnsOwn", async () => {
  const body = await textBody("text.ndjson");
  assert.equal(body.prompt_tokens, 2706);
  assert.equal(body.cached_tokens, 2536);
  assert.equal(body.completion_tokens, 124);
  assert.ok(!body.cost_usd, "the CLI reported no cost");
});

// The same for the turn a hook rewrote.
test("CodexCli.UsageIsTheTurnsOwnForATurnWhoseHookRewrote", async () => {
  const body = await textBody("text_patch.ndjson");
  assert.equal(body.prompt_tokens, 5192);
  assert.equal(body.cached_tokens, 2304);
  assert.equal(body.completion_tokens, 142);
});

// On the server mode the CLI reports the usage of each model response of the thread, as that response's own figures and as the thread's running total;
// a turn can hold several responses, so the turn's usage is the sum of its responses' own figures: the first thread's turn holds two responses (2450
// input, 1000 cached, 50 output each), the second thread's one (3406, 3392, 34). Each call gets one record, with the sum of its own.
test("CodexCli.UsageIsTheTurnsOwnOnTheServerMode", () =>
  withCodex({}, async (rig) => {
    const { done: first, process } = await startProcess(rig, { agent: "pair-agent" });
    await awaitWritten(rig, process, "thread/start", 1);
    const second = (await rig.call("reply with the word ready", {})).done;
    await awaitWritten(rig, process, "thread/start", 2);
    const lines = captureTexts("server.ndjson");
    lines.splice(1, 0, '{"id":3,"tag":"thread:call-2","result":{"thread":{"id":"THREAD-2"}}}');
    const { AcpReplay } = await import("./acp_replay.mjs");
    const replay = AcpReplay.ofNdjson(`${lines.join("\n")}\n`);
    assert.ok(await replay.playUntil(process, 4), replay.why);
    await awaitWritten(rig, process, "turn/start", 2);
    const input = { ...JSON.parse(captureTexts("server_hooks.ndjson").find((one) => one.includes('"PreToolUse"') && one.includes('"Bash"'))), session_id: "THREAD-1" };
    assert.equal((await rig.hookOf(input)).hookSpecificOutput.permissionDecision, "allow");
    assert.ok(await replay.play(process), replay.why);
    const alpha = (await first).body;
    const beta = (await second).body;
    assert.equal(alpha.prompt_tokens, 4900);
    assert.equal(alpha.cached_tokens, 2000);
    assert.equal(alpha.completion_tokens, 100);
    assert.equal(beta.prompt_tokens, 3406);
    assert.equal(beta.cached_tokens, 3392);
    assert.equal(beta.completion_tokens, 34);
  }));

// A turn that reported nothing gives no usage, not a zero one.
test("CodexCli.UsageIsTheTurnsOwnForATurnThatReportedNothing", () =>
  withCodex({}, async (rig) => {
    const { done, process, replay } = await openCall(rig, {}, opening().say({ method: "turn/completed", params: { threadId: "SESSION-1", turn: { id: "TURN-1", items: [], status: "completed" } } }));
    assert.ok(await replay.play(process), replay.why);
    const body = (await done).body;
    assert.ok(!(body.prompt_tokens > 0) && !(body.completion_tokens > 0), `a usage was recorded: ${JSON.stringify(body)}`);
  }));

// The recorded notice of the rate limit carries nothing (every window null): it makes no report of the plan's limits.
test("CodexCli.PlanLimitsARecordedNoticeThatCarriesNothingMakesNoReport", async () => {
  const body = await textBody("text.ndjson");
  assert.ok(!("plan_limits" in body), JSON.stringify(body.plan_limits));
});

// The CLI sends its rate-limit snapshot after every model response, on a local server too, with nothing in it but the limit's id. Only the windows it
// carries values for are read, and what an update leaves null keeps the reading it had: an empty update never wipes a reading. The values are made from
// the schema's fields (usedPercent, windowDurationMins, resetsAt, each window or null): no run with a login is recorded, so none holds a value. Each
// call reports its last snapshot at its end.
test("CodexCli.PlanLimitsFromRateLimitsUpdated", () =>
  withCodex({}, async (rig) => {
    const fiveHours = { usedPercent: 62, windowDurationMins: 300, resetsAt: 1792690800 };
    const sevenDays = { usedPercent: 10, windowDurationMins: 10080, resetsAt: 1793295600 };
    const fiveHoursLater = { usedPercent: 80, windowDurationMins: 300, resetsAt: 1792690800 };
    // Three calls in turn: both windows; the primary alone; an empty snapshot and then the secondary alone.
    const script = new Script();
    script.opened("T-1", "N-1").say(rateLimits(fiveHours, sevenDays)).answered("T-1", "N-1", "one");
    script.opened("T-2", "N-2").say(rateLimits(fiveHoursLater, null)).answered("T-2", "N-2", "two");
    script.opened("T-3", "N-3").say(rateLimits(null, null)).say(rateLimits(null, sevenDays)).answered("T-3", "N-3", "three");
    const { done, process } = await startProcess(rig, {});
    const replay = script.replay();
    const bodies = [];
    for (const [at, end] of [8, 16, 25].entries()) {
      const call = at === 0 ? done : (await rig.call("reply with the word ready", {})).done;
      assert.ok(await replay.playUntil(process, end), replay.why);
      bodies.push((await call).body);
    }
    const [one, two, three] = bodies.map((body) => body.plan_limits);
    // A snapshot with both windows: a window for each, the used fraction and the reset in unix seconds.
    assert.equal(one.length, 2);
    assert.equal(one[0].label, "primary");
    assert.equal(one[0].used_fraction, 0.62);
    assert.equal(one[0].resets_at, 1792690800);
    assert.equal(one[1].label, "secondary");
    assert.equal(one[1].used_fraction, 0.1);
    assert.equal(one[1].resets_at, 1793295600);
    // An update that carries only the primary window changes it and keeps the secondary the earlier snapshot gave.
    assert.equal(two.length, 2);
    assert.equal(two[0].used_fraction, 0.8);
    assert.equal(two[1].used_fraction, 0.1);
    // An update with nothing in it leaves the reading as it was.
    assert.equal(three.length, 2);
    assert.equal(three[0].used_fraction, 0.8, "an empty update wiped the reading");
    assert.equal(three[1].used_fraction, 0.1);
  }));

// The turn's context reaches the model through the hook on a submitted prompt: its answer carries the held context as the prompt hook's additional
// context, which the CLI shows the model as a developer message. The mode says that is its channel and that nothing is added after a tool.
test("CodexCli.PromptHookCarriesTheContext", () =>
  withCodex({}, async (rig) => {
    const mode = pluginFacts().modes.server;
    assert.equal(mode.context, "prompt");
    assert.equal(mode.after_tool ?? true, false);
    const note = "Context note from Beethoven: the courier's name is Marisol Quent.";
    const segment = { id: "memory:note:courier:1", type: "Memory", text: note };
    await openCall(rig, { agent: "x", messages: [{ role: "user", content: `${note}\n\nreply with the word ready`, text: "reply with the word ready", segments: [segment] }] });
    const input = JSON.parse(captureTexts("server_hooks.ndjson").find((one) => one.includes('"UserPromptSubmit"')));
    const printed = await rig.hookOf(input);
    assert.equal(printed.hookSpecificOutput.hookEventName, "UserPromptSubmit", JSON.stringify(printed));
    assert.ok(String(printed.hookSpecificOutput.additionalContext).includes(note), JSON.stringify(printed));
  }));

// With no context held, the prompt hook's answer is empty.
test("CodexCli.PromptHookCarriesNothingWhenNothingIsHeld", () =>
  withCodex({}, async (rig) => {
    await openCall(rig, { agent: "x" });
    const input = JSON.parse(captureTexts("server_hooks.ndjson").find((one) => one.includes('"UserPromptSubmit"')));
    assert.deepEqual(await rig.hookOf(input), {});
  }));

// A plain call whose ask holds three messages (a question, its answer and the next question) reaches the CLI with all three, in the order of the chat:
// the thread's turn holds the history, not only the last message.
test("CodexCli.ACallsThreadIsOpenedWithTheWholeTranscript", () =>
  withCodex({}, async (rig) => {
    const asked = "name the first harbour on the coast";
    const answered = "The first harbour is Tern Quay.";
    const text = "and what is the second harbour called";
    const opened = await openCall(rig, { messages: [message("user", asked), message("assistant", answered), message("user", text)] });
    const sent = String((await requestLine(rig, opened.process, "turn/start")).params.input[0].text);
    const firstAt = sent.indexOf(asked);
    const answerAt = sent.indexOf(answered);
    const lastAt = sent.indexOf(text);
    assert.ok(firstAt >= 0, `the first message is missing from the turn: ${sent}`);
    assert.ok(answerAt >= 0, `the answer is missing from the turn: ${sent}`);
    assert.ok(lastAt >= 0, sent);
    assert.ok(firstAt < answerAt, `the history is out of order: ${sent}`);
    assert.ok(answerAt < lastAt, `the history is out of order: ${sent}`);
  }));
