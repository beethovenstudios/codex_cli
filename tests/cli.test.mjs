// The Codex plugin as it comes with Beethoven in files/plugins/codex_cli, run on the cli_host library: its manifest, account, models and routes,
// its start on both modes, its hook and the generic calls the hook's inputs become, its turns replayed from the recorded captures, the trust of its
// hooks, several agents carried in its one process, and its facts.
// SPDX-License-Identifier: Apache-2.0
//
// Each case loads the plugin and the library into the engine's run mode (tests/rig.mjs). The made-up Codex behind the process spawner is played
// from the captures committed under tests/fixtures/ by tests/acp_replay.mjs, which answers each request the library wrote with the recorded
// response for its method under the library's own id. The one-shot text mode is proven by no recording of a served run, so the cases of that mode
// run on the plugin's facts re-edited with the text mode proven and the server mode not (`textMode`).

import { test } from "node:test";
import assert from "node:assert/strict";

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { Script, openCall, requestLine, startProcess } from "./codex.mjs";
import { ID, allowedWith, awaitWritten, captureJson, captureLines, manifest, paramOf, pluginDir, pluginFacts, pluginJson, pluginText, refusedWith, updatedOf, withCodex, withMethod } from "./rig.mjs";

const NOTICE_KEY = `web_${ID}__notice`;
const NAME_KEY = `web_${ID}__display_name`;
/** Every language folder of the plugin's packs, each with what its web.json holds under the key (undefined: the key is missing). */
const packWords = (key) => readdirSync(join(pluginDir, "localization")).map((lang) => [lang, JSON.parse(readFileSync(join(pluginDir, "localization", lang, "web.json"), "utf8")).web?.[key]]);

// ---- the plugin on the library ----------------------------------------------------------------------------------------------------------

// The product plugin's folder loads on the library: it requires cli_host, its manifest grants what the library calls (a console for the CLI's
// login, and no installer, since it has no install command, and no loopback) and it starts and provides every slot a CLI on the library provides:
// the cli style, a route source and an account.
test("CodexCli.TheProductPluginStartsOnTheLibraryAndProvidesEverySlot", () =>
  withCodex({}, async ({ engine, vendor }) => {
    const info = manifest();
    assert.deepEqual(info.requires, ["cli_host"]);
    assert.equal(info.memory_mb, 64);
    for (const slot of ["llm_style", "route_source", "account"]) assert.ok(slot in info.provides, `codex_cli does not provide ${slot}`);
    assert.ok(!("outside_coordinator" in info.provides), "codex_cli still provides the retired slot");
    assert.deepEqual(info.provides.llm_style.styles, ["cli"]);
    for (const grant of ["process", "folder", "relay", "serve", "clock", "usage", "config", "prompts", "console", "locale"]) {
      assert.ok(grant in info.capabilities, `codex_cli is not granted ${grant}`);
    }
    // The one file of the user's home the plugin may link into a run's home is the login of the user's Codex home.
    assert.deepEqual(info.capabilities.folder.home_links, { login: ".codex/auth.json" }, "codex_cli's folder grant does not name the user's login");
    // CODEX_HOME moves the CLI's home, and with it the login: the grant names the variable that moves .codex.
    assert.deepEqual(info.capabilities.folder.home_vars, { ".codex": "CODEX_HOME" }, "codex_cli's folder grant does not follow CODEX_HOME");
    assert.ok(!("loopback" in info.capabilities), "codex_cli has no use for the loopback grant");
    const process = info.capabilities.process;
    assert.deepEqual(process.programs, ["codex"]);
    assert.equal(process.max_live, 1);
    assert.equal(process.per, "plugin");
    assert.equal(info.capabilities.locale.prefix, "web_codex_cli__");
    assert.equal(vendor.started.id, ID, "the library or codex_cli did not load");
    assert.deepEqual(vendor.started.libraries, ["cli_host"]);
    assert.ok(Array.isArray((await engine.routes(5000)).body.routes), "codex_cli provides no route source");
    assert.equal(typeof (await engine.ask("account", "status", {})).body.login, "boolean", "codex_cli provides no account");
    assert.ok((await engine.routes(5000)).body.routes.every((route) => route.api_style === "cli"), "codex_cli provides no llm_style cli");
  }));

// The folder is the library's alone: it loads as a product plugin and holds the vendor's files.
test("CodexCli.ItRunsOnThePluginEngineAlone", () =>
  withCodex({}, async () => {
    for (const file of ["cli.json", "config.json", "lib/vendor.js", "lib/hooks.js", "lib/patch.js", "lib/model_values.js", "prompts/system/codex_cli.en.xml"]) {
      assert.ok(pluginText(file) !== "", `codex_cli has no ${file}`);
    }
    const config = pluginJson("config.json");
    assert.ok("program" in config);
    assert.ok("routes" in config);
    assert.deepEqual(config.routes.value, [], "the default routes list is not empty");
  }));

// The table ticks the GPT models the CLI lists, in the catalog's order, and not its review helper; each ticked model brings one route from the
// table, registered as codex_cli/<id>. A route made from the table cannot answer until a key is given, which is the call's to report, so the case
// asks that the route exists and not that it answers.
test("CodexCli.ItsTableIsItsOwnModelsOn", () =>
  withCodex({}, async (rig) => {
    const table = pluginFacts().models;
    const ids = ["gpt-5.6-sol", "gpt-5.6-terra", "gpt-5.6-luna", "gpt-5.5", "gpt-5.4", "gpt-5.4-mini", "gpt-5.2", "codex-auto-review"];
    assert.equal(table.length, 8);
    table.forEach((model, at) => {
      assert.equal(model.id, ids[at]);
      assert.equal(model.on ?? !(at < 7), at < 7, `${ids[at]}: only the review helper is off`);
    });
    assert.ok(!("model_names" in pluginFacts()), "the table holds the names; a second list would hold each id twice");
    const routes = await rig.routes();
    assert.equal(routes.length, 7, "the table's seven ticked models brought another number of routes");
    for (const id of ids.slice(0, 7)) {
      const route = routes.find((one) => one.model === id);
      assert.ok(route, `no route was brought for ${id}`);
      assert.equal(route.key, `plugin:codex_cli/${id}`);
      assert.equal(route.register, `codex_cli/${id}`);
      assert.equal(route.api_style, "cli");
    }
  }));

// The seven GPT models need the ChatGPT plan, and the plan table names it; the review helper needs no plan.
test("CodexCli.ItsModelsNameTheChatGptPlan", () => {
  const { plans, models } = pluginFacts();
  assert.equal(plans.length, 1, "the plan table does not hold exactly the ChatGPT plan");
  assert.equal(plans[0].id, "chatgpt");
  assert.ok(plans[0].name, "the ChatGPT plan has no name");
  assert.equal(models.length, 8);
  for (const model of models) {
    if (model.id.startsWith("gpt-")) assert.deepEqual(model.plans, ["chatgpt"], model.id);
    else assert.deepEqual(model.plans ?? [], [], `${model.id} needs a plan`);
  }
  return Promise.resolve();
});

// The account offers a login (the facts name its arguments, and a run's home carries the login the user made), and neither an install (the plugin
// gives no install command) nor a refresh (the CLI's model list is the table's); the panel shows the CLI's name and its notice.
test("CodexCli.ItsAccountOffersLoginAndNeitherInstallNorRefresh", () =>
  withCodex({}, async ({ engine }) => {
    const status = (await engine.ask("account", "status", {})).body;
    assert.equal(status.login, true, "the account offers no login");
    assert.equal(status.install, false, "the account offers an install, which Codex has no command for");
    assert.equal(status.refresh, false, "the account offers a refresh, which Codex has no model-list command for");
    assert.equal(status.display_name, NAME_KEY);
    assert.equal(status.notice[0].key, NOTICE_KEY);
    assert.equal(packWords(NAME_KEY).find(([lang]) => lang === "en")[1], "Codex");
    for (const [lang, text] of packWords(NAME_KEY)) assert.ok(typeof text === "string" && text.length > 0, `${lang} pack holds no display name`);
    const question = (await engine.ask("account", "install_argv", {})).body;
    assert.ok(!(question.argv?.length > 0), "the plugin gave an install command");
    assert.ok(!question.install_id, "the plugin gave an install id");
  }));

// A login opens a console on the CLI's own program with the facts' login arguments, and ends when its window closes. The console runs in the user's
// own environment, so the login lands in the user's own Codex home.
test("CodexCli.LoginOpensTheCliOwnConsoleWithItsArgs", () =>
  withCodex({}, async (rig) => {
    const status = (await rig.engine.ask("account", "status", {})).body;
    assert.equal(status.login, true, "the account offers no login");
    const login = rig.engine.ask("account", "login", { login_id: await rig.engine.mintLogin(), program: "" });
    await rig.awaitOpened(1);
    assert.equal(rig.consoles.opened.length, 1);
    assert.equal(rig.consoles.opened[0].program, "/ram/bin/codex", "the login did not open the CLI's own program");
    assert.deepEqual(rig.consoles.opened[0].args, ["login"]);
    rig.closeWindow();
    const outcome = (await login).body;
    assert.equal(outcome.code, "login_opened", outcome.detail);
  }));

// The CLI runs on a home folder of the session's own, and that home carries the user's own login: its auth file is a link to the one in the user's
// Codex home, so the CLI reads the login the user made with it, and its own refresh of that login lands in the user's file. Nothing of the file is
// copied into the session.
test("CodexCli.TheRunsHomeLinksTheUsersOwnLogin", () =>
  withCodex({ home: "/ram/home" }, async (rig) => {
    const login = "/ram/home/.codex/auth.json";
    rig.engine.folderSeed(login, "the user's login");
    await rig.started();
    const dir = await rig.sessionDir();
    assert.deepEqual((await rig.engine.folderLinks()).links, { [`${dir}/.bvn/codex_home/auth.json`]: login }, "the run's home does not link the user's login");
    assert.equal(await rig.written("/.bvn/codex_home/auth.json"), undefined, "the user's login was copied into the run's home");
    assert.equal((await rig.engine.folderRead(login)).text, "the user's login");
  }));

// A user who moved Codex's home with CODEX_HOME keeps the login there, and their own Codex reads it there: the run's home links the auth file under
// the variable's value, not the one a home folder may still hold from before.
test("CodexCli.TheRunsHomeLinksTheLoginWhereCodexHomeSays", () =>
  withCodex({ home: "/ram/home", variables: { CODEX_HOME: "/ram/moved/codex" } }, async (rig) => {
    rig.engine.folderSeed("/ram/home/.codex/auth.json", "an old login left in the home");
    const login = "/ram/moved/codex/auth.json";
    rig.engine.folderSeed(login, "the user's login");
    await rig.started();
    const dir = await rig.sessionDir();
    assert.deepEqual((await rig.engine.folderLinks()).links, { [`${dir}/.bvn/codex_home/auth.json`]: login }, "the run's home does not link the login where CODEX_HOME says");
  }));

// A user who never logged in to Codex has no auth file: the run's home links nothing and holds no auth file, the run starts all the same, and the
// account offers the login, as Claude Code's does.
test("CodexCli.WithNoLoginOfTheUsersTheRunStartsAndLoginIsOffered", () =>
  withCodex({ home: "/ram/home" }, async (rig) => {
    await rig.started();
    assert.deepEqual((await rig.engine.folderLinks()).links, {});
    assert.equal(await rig.written("/.bvn/codex_home/auth.json"), undefined, "an auth file was made up for the run's home");
    const status = (await rig.engine.ask("account", "status", {})).body;
    assert.equal(status.login, true, "the account offers no login to a user who has none");
  }));

// The program is found in the search folders the manifest's process grant names for this platform, and the process starts from there: Codex's own
// installer puts the program under the user's local programs, and npm puts a global install beside it, in that order.
test("CodexCli.TheProgramIsFoundInItsSearchFolders", () =>
  withCodex({ searchFolders: true }, async (rig) => {
    const dirs = manifest().capabilities.process.search_dirs;
    assert.deepEqual(dirs.windows, [["%LOCALAPPDATA%", "Programs", "OpenAI", "Codex", "bin"].join("\\"), ["%APPDATA%", "npm"].join("\\")]);
    assert.deepEqual(dirs.posix, ["~/.local/bin"]);
    const { process } = await rig.started();
    const program = process.child.program;
    assert.notEqual(program, "/ram/bin/codex", "the process started from the pin, not from a search folder");
    assert.ok(program.includes("OpenAI") || program.includes(".local"), `the process did not start from a search folder: ${program}`);
  }));

// ---- the start --------------------------------------------------------------------------------------------------------------------------

/** The argument that follows the first @p flag in @p args, or "". */
const valueAfter = (args, flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : "");
/** The values of every `-c key=value` pair of @p args whose key is @p key. */
const configValues = (args, key) => args.flatMap((arg, at) => (arg === "-c" && String(args[at + 1]).startsWith(`${key}=`) ? [args[at + 1].slice(key.length + 1)] : []));
const forwardSlashed = (text) => text.replaceAll(String.fromCharCode(92), "/");
const MODEL = "gpt-5.5";

// A plain call's start holds no argument that drops the hook or turns the CLI's own approvals off: the server mode, started with no model argument
// and nothing else of the type.
test("CodexCli.NoStartArgumentDropsTheHookOnAPlainCallsStart", () =>
  withCodex({}, async (rig) => {
    const forbidden = new Set(readFileSync(join(pluginDir, "tests", "fixtures", "forbidden_args.txt"), "utf8").split(/\r?\n/).filter((line) => line !== "" && !line.startsWith("#")));
    assert.ok(forbidden.size > 0, "no forbidden argument was read");
    const forbids = (argument) => {
      if (forbidden.has(argument)) return true;
      const equals = argument.indexOf("=");
      return equals >= 0 && (forbidden.has(argument.slice(0, equals)) || forbidden.has(argument.slice(equals + 1)));
    };
    const { process } = await rig.started();
    const args = process.child.argv;
    assert.ok(args.length > 0);
    assert.equal(args[0], "app-server");
    for (const argument of args) assert.ok(!forbids(argument), `${argument} is an argument no CLI start may carry`);
  }));

// With no effort asked for, none is sent on the turn.
test("CodexCli.ServedStartArgsACallWithNoEffortSendsNone", () =>
  withCodex({}, async (rig) => {
    const opened = await openCall(rig, {});
    const turn = await requestLine(rig, opened.process, "turn/start");
    assert.ok(!("effort" in turn.params), JSON.stringify(turn));
  }));

// The one-shot mode runs a single `exec` turn with the CLI's tools off: no shell, no web, no subagents, and writes refused by the sandbox; the system
// prompt is a file of the session, the prompt rides stdin, and the user's instruction files and home stay out of reach.
test("CodexCli.TextStartArgs", () =>
  withCodex({ textMode: true }, async (rig) => {
    const text = "reply with the word ready";
    await rig.call(text, { effort: "high", system: "be brief" });
    const process = await rig.server(0);
    const dir = await rig.sessionDir(0);
    const args = process.child.argv;
    assert.equal(args[0], "exec");
    for (const present of ["--json", "--ephemeral", "--skip-git-repo-check"]) assert.equal(args.filter((arg) => arg === present).length, 1, present);
    // The home is the session's own, and the route the call runs on is written into its configuration file, so the CLI must read that file: the flag
    // that keeps the configuration out is not given.
    assert.equal(args.filter((arg) => arg === "--ignore-user-config").length, 0);
    assert.equal(valueAfter(args, "-s"), "read-only");
    assert.equal(valueAfter(args, "--disable"), "shell_tool");
    assert.equal(forwardSlashed(valueAfter(args, "-C")), dir);
    assert.equal(valueAfter(args, "-m"), MODEL);
    assert.deepEqual(configValues(args, "web_search"), ['"disabled"']);
    assert.deepEqual(configValues(args, "agents.enabled"), ["false"]);
    assert.deepEqual(configValues(args, "project_root_markers"), ["[]"]);
    assert.equal(configValues(args, "model_reasoning_effort").length, 1);
    assert.ok(configValues(args, "model_reasoning_effort")[0].includes("high"));
    assert.equal(configValues(args, "model_instructions_file").length, 1);
    assert.ok(forwardSlashed(configValues(args, "model_instructions_file")[0]).includes(`${dir}/system.md`));
    assert.deepEqual(configValues(args, "hooks.PreToolUse"), []);
    // The prompt is read from stdin (`-`, last), and stdin closes after it: a one-shot call.
    assert.equal(args.at(-1), "-");
    await process.child.awaitStdin((one) => one.stdinClosed);
    assert.ok(process.child.stdin.endsWith(`${text}\n`), process.child.stdin);
    assert.ok((await rig.written("/system.md")).startsWith("be brief"));
    const home = process.child.env.CODEX_HOME;
    assert.ok(home, "the start sets no CODEX_HOME");
    assert.ok(forwardSlashed(home).startsWith(`${dir}/`), home);
  }));

// With no model and no effort asked for, neither is sent.
test("CodexCli.TextStartArgsWithNoModelAndNoEffortSendNeither", () =>
  withCodex({ textMode: true }, async (rig) => {
    await rig.call("reply with the word ready", { model: "" });
    const args = (await rig.server(0)).child.argv;
    assert.equal(args.filter((arg) => arg === "-m").length, 0);
    assert.deepEqual(configValues(args, "model_reasoning_effort"), []);
  }));

// The app-server takes no model argument: 0.146.0 refuses -m with "unexpected argument '-m' found" and exits, so a start that passes one never runs. One
// process carries threads on several models, so the start names no model at all, neither by -m nor by a setting; each thread's model rides its own
// thread request.
test("CodexCli.AppServerStartNamesNoModel", () =>
  withCodex({}, async (rig) => {
    // The captured start that ran: app-server with no -m.
    const run = captureJson("process_coordinator_beside_plain.json").runs.find((one) => one.tag === "oc0_codex_c3a");
    assert.ok(run);
    const started = run.protocol[0].line.started;
    assert.ok(Array.isArray(started) && started.length > 1);
    assert.equal(started[1], "app-server");
    assert.equal(started.filter((arg) => arg === "-m").length, 0);
    const opened = await openCall(rig, {});
    const args = opened.process.child.argv;
    assert.equal(args[0], "app-server");
    for (const flag of ["-m", "--model"]) assert.equal(args.filter((arg) => arg === flag).length, 0);
    assert.deepEqual(configValues(args, "model"), []);
    // The model a call asked for still reaches the CLI, on the call's thread.
    assert.equal(paramOf(await requestLine(rig, opened.process, "thread/start"), "model"), MODEL);
  }));

// The server mode's process starts with no effort: each call's effort rides its own turn, and a call that asks for none runs on the CLI's own default, so
// the effort of the request that started the process reaches no other thread.
test("CodexCli.TheServerProcessStartsWithNoEffort", () =>
  withCodex({}, async (rig) => {
    const { done, process } = await startProcess(rig, { effort: "high" });
    assert.deepEqual(configValues(process.child.argv, "model_reasoning_effort"), [], "the process starts on one request's effort");
    const script = new Script().opened("THREAD-1", "TURN-1").answered("THREAD-1", "TURN-1", "one").opened("THREAD-2", "TURN-2");
    const replay = script.replay();
    assert.ok(await replay.playUntil(process, 7), replay.why);
    await done;
    const second = (await rig.call("reply with the word ready", {})).done;
    let secondDone = false;
    second.then(() => { secondDone = true; }).catch(() => {});
    assert.ok(await replay.playUntil(process, script.size), replay.why);
    await awaitWritten(rig, process, "turn/start", 2);
    const turns = withMethod(process.lines(), "turn/start");
    assert.equal(turns.length, 2);
    assert.equal(paramOf(turns[0], "effort"), "high");
    assert.ok(!("effort" in turns[1].params), JSON.stringify(turns[1]));
    assert.equal(secondDone, false);
  }));

// ---- the hook's inputs and the serve handler's verdicts ----------------------------------------------------------------------------------------

/** The recorded hook inputs of the served recording. */
const hookInputs = () => captureLines("server_hooks.ndjson");
const hookNamed = (inputs, event, tool, nth = 0) =>
  inputs.filter((one) => one.hook_event_name === event && (tool === "" || one.tool_name === tool))[nth];

// Each recorded hook input becomes the generic call Beethoven decides on, with its own tool and arguments, and each decision becomes the answer the CLI's
// hook contract reads.
test("CodexCli.ServedHookAnswers", () =>
  withCodex({}, async (rig) => {
    await openCall(rig, { agent: "hook-agent" });
    const inputs = hookInputs();
    const served = async (input) => {
      assert.ok(input, "the recording holds no such hook input");
      const seen = await rig.throughTheHandler(input);
      assert.ok(seen.served, `the hook input reached no served call: ${JSON.stringify(input)}`);
      assert.equal(seen.served.agent_name, "hook-agent", "the call was not served under its thread's agent");
      return seen.served;
    };
    // The shell is named Bash by the hook; its command is the line, the folder is the one the hook input names, and the argument the rewrite replaces is
    // the command.
    const shell = hookNamed(inputs, "PreToolUse", "Bash");
    let call = await served(shell);
    assert.equal(call.form, "command");
    assert.equal(call.vendor_tool, "Bash");
    assert.equal(call.served_tool, "run");
    assert.deepEqual(call.args, { line: "Set-Content -Path made.txt -Value MADE", cwd: shell.cwd });
    assert.equal(call.rewrite_key, "command");
    assert.equal(call.call_id, "CALL-1");
    assert.notEqual(call.caller, "", "the hook names no call, so a process of several calls refuses it");
    assert.equal(call.refusal, "");
    // A patch that adds a file is a file created with that text; the patch text is the argument the rewrite replaces.
    call = await served(hookNamed(inputs, "PreToolUse", "apply_patch"));
    assert.equal(call.form, "edit");
    assert.equal(call.served_tool, "create_file");
    assert.deepEqual(call.args, { path: "made.txt", text: "MADE\n" });
    assert.equal(call.rewrite_key, "command");
    assert.equal(call.call_id, "CALL-2");
    // A tool of an MCP server is named mcp__<server>__<tool>; the CLI turns the tool's slash into an underscore.
    call = await served(hookNamed(inputs, "PreToolUse", "mcp__mock__symbols_lookup"));
    assert.equal(call.form, "mcp");
    assert.equal(call.vendor_tool, "mcp_tool");
    assert.equal(call.mcp_server, "mock");
    assert.equal(call.served_tool, "symbols_lookup", "the host is asked about the server's own tool");
    assert.equal(call.call_id, "CALL-4");
    // The hook after a tool and the hook on a prompt are no served call: the first has nothing to add, the second asks for the turn's context, which is
    // empty here.
    const after = await rig.throughTheHandler(hookNamed(inputs, "PostToolUse", "Bash"));
    assert.equal(after.served, undefined);
    assert.deepEqual(after.answer, {});
    const prompt = await rig.throughTheHandler(hookNamed(inputs, "UserPromptSubmit", ""));
    assert.equal(prompt.served, undefined);
    assert.deepEqual(prompt.answer, {});
    // A served call is allowed with the one argument the native tool must run on: the relay's line for a command. The CLI then needs no approval for it.
    rig.state.verdict = allowedWith({ command: "RELAY-LINE" }, "command");
    assert.deepEqual(await rig.hookOf(shell), { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "allow", updatedInput: { command: "RELAY-LINE" } } });
    // An allowed call that is not rewritten runs on the CLI's own input.
    rig.state.verdict = allowedWith({}, "");
    const unchanged = await rig.hookOf(shell);
    assert.equal(unchanged.hookSpecificOutput.permissionDecision, "allow", JSON.stringify(unchanged));
    assert.deepEqual(updatedOf(unchanged), shell.tool_input);
    // A refusal denies the call with the tell as the reason, which the model reads, and carries no rewrite.
    rig.state.verdict = refusedWith("[serve.read_again]");
    assert.deepEqual(await rig.hookOf(shell), { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: "[serve.read_again]" } });
  }));

// Every tool the model is offered is a key of the table, with the form and the names C++ needs to decide it. The CLI offers no read, search or listing
// tool: files are read through the shell, which Beethoven serves.
test("CodexCli.TableCoversTheInit", () => {
  const all = pluginFacts();
  const { tools } = all;
  const offered = captureJson("tools.json");
  assert.ok(Array.isArray(offered), "tools.json is not a list");
  // The table also holds the plugin's one name for any tool of an MCP server, and the tools of the leading mode.
  assert.ok(Object.keys(tools).length >= offered.length + 1);
  assert.equal(tools.mcp_tool.form, "mcp");
  for (const name of offered) assert.ok(name in tools, `the model is offered ${name}, which the tool table does not name`);
  for (const [tool, form] of Object.entries({ shell_command: "command", apply_patch: "edit", update_plan: "inert", list_mcp_resources: "mcp", list_mcp_resource_templates: "mcp",
    read_mcp_resource: "mcp", request_user_input: "deny", view_image: "deny", tool_search: "deny" })) {
    assert.ok(tool in tools, tool);
    assert.equal(tools[tool].form, form, tool);
  }
  // The hook names the shell tool Bash, and its command runs under PowerShell.
  assert.equal(tools.shell_command.hook_name, "Bash");
  assert.equal(tools.shell_command.shell, "powershell");
  // Every tool the hook can name resolves to an entry (a tool of an MCP server is the plugin's mcp_tool, checked above).
  const holds = (name) => name in tools || Object.values(tools).some((entry) => entry.hook_name === name);
  for (const input of hookInputs()) {
    const tool = input.tool_name ?? "";
    if (tool !== "" && !tool.startsWith("mcp__")) assert.ok(holds(tool), `the hook names ${tool}, which the table does not hold`);
  }
  // Every refused tool names a tell (the facts' own: serve.<word>); a served tool names none.
  for (const [name, entry] of Object.entries(tools)) {
    if (entry.form === "deny") assert.match(String(entry.tell), /^serve\.[a-z_]+$/, `${name} names the tell '${entry.tell}'`);
    else assert.ok(!entry.tell, `${name} is served and names a refusal`);
  }
  // The context rides the prompt hook; nothing a hook after a tool says reaches the model.
  assert.equal(all.modes.server.context, "prompt");
  assert.equal(all.modes.server.after_tool ?? true, false);
  return Promise.resolve();
});

// ---- the hook's clock, the refusal of a call with no role, and what every CLI plugin shares -------------------------------------------------------

// The hook's timeout is written for every start the relay's clock is given to, not only a coordinator's: a plain call on the process that carries the
// coordinator's mode runs on a key that can carry a coordinator, so its hook is given the ceiling too.
test("CodexCli.APlainCallsHookOnAProcessThatCarriesACoordinatorIsGivenTheCeilingAsItsTimeout", () =>
  withCodex({}, async (rig) => {
    await rig.started();
    const conf = JSON.parse(await rig.written("/bvn_relay.json"));
    assert.equal(conf.held_ceiling_s, 600);
    const config = await rig.config(0);
    const at = config.indexOf("timeout = ");
    assert.ok(at >= 0, config);
    assert.equal(Number.parseInt(config.slice(at + "timeout = ".length), 10), conf.held_ceiling_s, `the plain call's hook was given no timeout of the key's: ${config}`);
  }));

// A plain call that names no role is refused by the shared library before any process of the CLI starts: every session names the role of the agent it is
// opened for, whichever CLI carries it, and the library never guesses one.
test("CodexCli.APlainCallThatNamesNoRoleIsRefusedBeforeAnyProcessStarts", () =>
  withCodex({}, async (rig) => {
    const answer = (await (await rig.call("hello", { role: "" })).done).body;
    assert.equal(answer.finish_reason, "error");
    assert.match(answer.error, /role/);
    assert.match(answer.error, /codex_cli/, `the refusal does not name the CLI: ${answer.error}`);
    assert.equal(rig.servers.length, 0, "a process was started for a call that names no role");
  }));

// OpenCode, Grok and Codex carry every agent as a session of the one server, so this plugin's process block carries no list of subagents to start and has
// no host seat: every field a session can differ in, the model first, is a field of the session itself.
test("CliPlugins.OpenCodeGrokAndCodexStartEveryAgentAsASessionOfTheOneServer", () => {
  const block = pluginFacts().process;
  assert.ok(block.carries.includes("server"), "codex_cli does not run one server");
  assert.ok(!block.carries.includes("subagents"), "codex_cli carries a list of subagents in its process start");
  assert.ok(!("host" in block), "codex_cli keeps a host seat for subagents");
  assert.ok(block.per_session.includes("model"), "codex_cli does not open each session on its own model");
  assert.ok(!block.per_session.includes("subagent"), "codex_cli lists a field only a started subagent set");
  return Promise.resolve();
});

// The mode in which a CLI runs with Beethoven's MCP server as the source of its tools is named `mcp`: no product plugin's facts hold the old name as a
// block, as the process block's mode, as a word the process carries, or anywhere in the file. The old name is joined from two parts so this case does not
// itself name it.
test("CliPlugins.NoVendorNamesTheOldMode", () => {
  const oldMode = `${"cli_"}${"runner"}`;
  const text = pluginText("cli.json");
  const all = JSON.parse(text);
  assert.ok(!(oldMode in all), `${ID} still has a block named ${oldMode}`);
  assert.notEqual(all.process?.mode, oldMode, `${ID} runs its process on the old mode`);
  for (const word of all.process?.carries ?? []) assert.notEqual(word, oldMode, `${ID} carries the old mode`);
  assert.ok(!text.includes(oldMode), `${ID} names the old mode somewhere in its facts`);
  return Promise.resolve();
});

const config = () => pluginJson("config.json");

// The setting that lets a model be used when the account's plan has lapsed is off by default: one checkbox, with its label and its help, so the user
// chooses to be billed per use and the plugin never does it unasked.
test("Vendors/VendorConfig.PayAsYouGoIsOffByDefault/codex_cli", () => {
  const setting = config().allow_pay_as_you_go;
  assert.ok(setting, `${ID} describes no allow_pay_as_you_go setting`);
  assert.equal(setting.value, false, `allow_pay_as_you_go is not off by default: ${JSON.stringify(setting.value)}`);
  assert.equal(setting.label_key, `web_${ID}__allow_pay_as_you_go`);
  assert.equal(setting.help_key, `web_${ID}__allow_pay_as_you_go_help`);
  return Promise.resolve();
});

// The setting that turns models on has no default choice (null), so the table's starting ticks are in force until the user changes one.
test("Vendors/VendorModelsOn.ModelsOnHasNoDefaultChoice/codex_cli", () => {
  const modelsOn = config().models_on;
  assert.ok(modelsOn && "value" in modelsOn, `${ID} describes no models_on setting`);
  assert.equal(modelsOn.value, null, `models_on has a default choice: ${JSON.stringify(modelsOn.value)}`);
  assert.equal(modelsOn.choices_of, "models");
  assert.equal(modelsOn.label_key, `web_${ID}__models_on`);
  return Promise.resolve();
});

// The declined-routes list the offer writes to is empty by default, keyed by the register name, and describes the two fields of an entry: the register (a
// name) and the address.
test("Vendors/VendorDeclinedList.TheDeclinedListIsEmptyByDefaultAndKeyedByRegister/codex_cli", () => {
  const list = config().native_declined;
  assert.ok(list, `${ID} has no native_declined list`);
  assert.deepEqual(list.value, [], "the default declined list is not empty");
  assert.equal(list.key, "register");
  assert.ok("register" in list.entry);
  assert.ok("base_url" in list.entry);
  return Promise.resolve();
});

// The longest hook timeout the CLI takes is named, as a placeholder the user's recording session replaces: it is not a recording, and the sources say so.
test("Vendors/VendorHookTimeout.TheFactsNameTheLongestHookTimeoutTheCliTakes/codex_cli", () => {
  const all = pluginFacts();
  assert.ok("hook_timeout_max_s" in all.mcp, "the mcp block names no longest hook timeout");
  assert.equal(all.mcp.hook_timeout_max_s, 600);
  assert.ok(all.sources["mcp.hook_timeout_max_s"], "no source says where the longest hook timeout comes from");
  return Promise.resolve();
});
