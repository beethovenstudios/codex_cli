// The trust of the hooks the plugin gives the CLI: the hash it writes for each hook by the CLI's own recipe, the listing it asks for before any call
// opens, the calls that wait for the trust, and the command file the hook runs.
// SPDX-License-Identifier: Apache-2.0
//
// The made-up Codex answers the handshake the way the CLI does (tests/codex.mjs answerHandshake): the home it runs in, a listing of the hooks it was
// given with the trust each has, and the edit that writes the trust.

import { test } from "node:test";
import assert from "node:assert/strict";

import { AcpReplay } from "./acp_replay.mjs";
import { HOOK_GROUPS, answerHandshake, givenGroups, hookCommand, homeOf, opening, ourListing, printResult, recipeHash, recordedListing, requestLine, Script, startProcess } from "./codex.mjs";
import { awaitWritten, paramOf, pluginFacts, withCodex, withMethod } from "./rig.mjs";

const B = String.fromCharCode(92);
const backslashed = (text) => text.replaceAll("/", B);

// The CLI runs a hook it was given only when it holds the hash it computes of the hook, so the plugin computes that hash itself, by the recipe the CLI's
// own listing was checked against. The recipe is first checked against the five recorded hooks and the hashes the CLI listed for them; the hashes the
// start writes for the hooks it gives, and the ones the edit writes for the plugin's listed hooks that are not trusted yet, are then that recipe's.
test("CodexCli.HookTrustIsWrittenFromTheRecipe", () =>
  withCodex({}, async (rig) => {
    // The recipe gives the hash the CLI listed for each of the five recorded hooks. Four run the recorded command; the fifth runs it with a double space,
    // and its hash differs.
    const recorded = recordedListing("untrusted");
    const foreign = [];
    let checked = 0;
    const commands = new Map();
    for (const group of recorded.result.data) {
      for (const hook of group.hooks) {
        const snake = hook.eventName.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
        assert.equal(recipeHash(snake, hook.matcher ?? null, hook.command, hook.timeoutSec ?? 0), hook.currentHash, hook.key);
        checked += 1;
        commands.set(hook.command, (commands.get(hook.command) ?? 0) + 1);
        foreign.push(hook);
      }
    }
    assert.equal(checked, 5);
    assert.equal(Math.max(...commands.values()), 4, "four of the five hooks run the recorded command");
    const { process } = await rig.started();
    // The file the start writes holds the recipe's hash of each hook it gives, for the command it gives.
    const config = await rig.config(0);
    const command = hookCommand(config);
    assert.notEqual(command, "", config);
    for (const group of givenGroups()) {
      assert.ok(config.includes(`trusted_hash = "${recipeHash(group.snake, group.matcher, command, 0)}"`), `${group.snake} is not trusted by its hash in\n${config}`);
    }
    // The CLI is asked which hooks it trusts once it has answered the handshake.
    const home = homeOf(process);
    printResult(process, await requestLine(rig, process, "initialize"), { codexHome: home });
    await awaitWritten(rig, process, "initialized", 1);
    const listed = await requestLine(rig, process, "hooks/list");
    // The plugin's hooks that are not trusted are trusted by an edit with the recipe's hash, under the key the CLI gave each; the recorded hooks, which
    // run another command, are left as they are.
    printResult(process, listed, ourListing(config, home, "untrusted", foreign));
    const write = await requestLine(rig, process, "config/batchWrite");
    assert.equal(write.params.reloadUserConfig, true);
    assert.equal(write.params.edits.length, 1);
    const edit = write.params.edits[0];
    assert.equal(edit.keyPath, "hooks.state");
    assert.equal(edit.mergeStrategy, "upsert");
    const file = `${home}${B}config.toml`;
    assert.equal(Object.keys(edit.value).length, HOOK_GROUPS.length, JSON.stringify(edit.value));
    for (const group of HOOK_GROUPS) {
      const key = `${file}:${group.snake}:0:0`;
      assert.ok(key in edit.value, key);
      assert.equal(edit.value[key].trusted_hash, recipeHash(group.snake, group.matcher, command, 600), key);
    }
  }));

// The served mode opens calls once the CLI reports its hooks trusted: every hook trusted at the first listing needs no second listing and no error.
test("CodexCli.TheModeOpensCallsWhenEveryHookIsTrusted", () =>
  withCodex({}, async (rig) => {
    const { done, process } = await startProcess(rig, {});
    await awaitWritten(rig, process, "thread/start", 1);
    assert.equal(withMethod(process.lines(), "hooks/list").length, 1);
    assert.deepEqual(withMethod(process.lines(), "config/batchWrite"), []);
    let ended = false;
    done.then(() => { ended = true; }).catch(() => {});
    await rig.settle();
    assert.equal(ended, false);
  }));

// The served mode is refused unless the CLI reports its hooks trusted: an untrusted hook is skipped without a word, and a call then runs with nothing in
// front of it. After the trust is written the hooks are listed again; a listing that still holds an untrusted hook is an error, and no call is opened
// after it.
test("CodexCli.TheModeIsRefusedWhenTheHooksAreNotTrusted", () =>
  withCodex({}, async (rig) => {
    const { done, process } = await startProcess(rig, {}, "untrusted", "untrusted");
    assert.ok(withMethod(process.lines(), "config/batchWrite").length >= 1, "the hooks were not trusted");
    assert.equal(withMethod(process.lines(), "hooks/list").length, 2, "the hooks were not listed again");
    const answer = (await done).body;
    assert.notEqual(answer.error, "");
    assert.ok(answer.error.includes("trust"), answer.error);
    assert.deepEqual(withMethod(process.lines(), "thread/start"), [], "a thread was asked for on hooks the CLI does not trust");
  }));

// A call opened before the CLI has said it trusts the hooks waits for that word: a thread made sooner would run its first turn with no hook in front of
// it, and a read through the shell would then run unasked. The thread is asked for once the listing says trusted, after the trust was written and the
// hooks listed again, and its turn follows.
test("CodexCli.ACallOpenedBeforeTheHooksAreTrustedWaitsForTheTrust", () =>
  withCodex({}, async (rig) => {
    const text = "reply with the word ready";
    const { done } = await rig.call(text, {});
    const process = await rig.server(0);
    await answerHandshake(rig, process, 0, "untrusted", "trusted");
    await awaitWritten(rig, process, "thread/start", 1);
    // The held thread is asked for once, after the listing that said trusted.
    const lines = process.lines();
    const lastListing = lines.reduce((last, one, at) => (one.method === "hooks/list" ? at : last), lines.length);
    const threadAt = lines.findIndex((one) => one.method === "thread/start");
    assert.equal(withMethod(lines, "thread/start").length, 1);
    assert.ok(lastListing < threadAt, "the thread was asked for before the listing that said trusted");
    // Its turn starts on the thread with the call's prompt, as any call's does.
    const replay = opening("THREAD-1").replay();
    assert.ok(await replay.playUntil(process, 4), replay.why);
    const started = await requestLine(rig, process, "turn/start");
    assert.equal(paramOf(started, "threadId"), "THREAD-1");
    assert.ok(String(started.params.input[0].text).endsWith(text));
    let ended = false;
    done.then(() => { ended = true; }).catch(() => {});
    await rig.settle();
    assert.equal(ended, false);
  }));

// A listing that is still not trusted after the trust was written ends every call that waits for it, each with an error of its own naming the trust, so
// no call waits on a mode that will never serve it.
test("CodexCli.AnUntrustedListingEndsEveryCallThatWaits", () =>
  withCodex({}, async (rig) => {
    const first = (await rig.call("reply with the word ready", {})).done;
    const process = await rig.server(0);
    const second = (await rig.call("reply with the word ready", {})).done;
    await answerHandshake(rig, process, 0, "untrusted", "untrusted");
    for (const call of [first, second]) {
      const answer = (await call).body;
      assert.notEqual(answer.error, "", "the call that waits is not ended");
      assert.ok(answer.error.includes("trust"), answer.error);
    }
    assert.deepEqual(withMethod(process.lines(), "thread/start"), []);
  }));

// The trust entries are keyed as the CLI keys them: by the home exactly as its environment gives it, then the configuration file's name. A start that
// cannot know the spelling the CLI keeps (a short name, another case) trusts the hooks under the home the CLI reports in its handshake, before it asks
// which hooks the CLI trusts.
test("CodexCli.TheHooksAreTrustedUnderTheHomeTheCliKeys", () =>
  withCodex({}, async (rig) => {
    const { process } = await rig.started();
    const home = homeOf(process);
    assert.notEqual(home, "");
    const config = await rig.config(0);
    const keyedAsGiven = config.includes(`${home}${B}config.toml:pre_tool_use:0:0`);
    // The CLI reports its home under a spelling the start did not write.
    const reported = ["C:", "BVN_CL~1", "s1", ".bvn", "codex_home"].join(B);
    printResult(process, await requestLine(rig, process, "initialize"), { codexHome: reported });
    printResult(process, await requestLine(rig, process, "hooks/list"), ourListing(config, reported, "untrusted"));
    const write = await requestLine(rig, process, "config/batchWrite");
    const edits = write.params.edits ?? [];
    const keyedAsReported = edits.length > 0 && `${reported}${B}config.toml:pre_tool_use:0:0` in (edits[0].value ?? {});
    assert.ok(keyedAsGiven || keyedAsReported, `the trust is keyed under neither the home the environment gives (${home}) nor the one the CLI reports`);
  }));

// A server keeps a call's entries only while the call runs. The half of that which a case can see: over many calls on one process every call ends once
// with its own answer, the process is started once, and a thread the CLI could not make ends its call with the CLI's error.
test("CodexCli.TheStateStaysFlatOverManyCalls", () =>
  withCodex({}, async (rig) => {
    const calls = 20;
    const script = new Script();
    for (let i = 0; i < calls; i += 1) script.opened(`THREAD-${i}`, `TURN-${i}`).answered(`THREAD-${i}`, `TURN-${i}`, `answer ${i}`);
    script.fail("thread/start", -32600, "no thread");
    const replay = script.replay();
    let process;
    for (let i = 0; i < calls; i += 1) {
      const text = `${String.fromCharCode(97 + (i % 26)).repeat(2048)} prompt ${i}`;
      let done;
      if (i === 0) {
        const started = await startProcess(rig, { messages: [{ role: "user", content: text, text, segments: [] }] });
        process = started.process;
        done = started.done;
      } else {
        done = (await rig.call(text, {})).done;
      }
      assert.ok(await replay.playUntil(process, (i + 1) * 7), replay.why);
      const answer = (await done).body;
      assert.equal(answer.error, "", `call ${i}: ${answer.error}`);
      assert.equal(answer.content, `answer ${i}`);
    }
    assert.equal(rig.servers.length, 1, "the kept process was started again");
    assert.equal(withMethod(process.lines(), "turn/start").length, calls);
    // A thread the CLI could not make ends its call, with the CLI's words.
    const failing = (await rig.call("reply with the word ready", {})).done;
    assert.ok(await replay.playUntil(process, script.size), replay.why);
    const answer = (await failing).body;
    assert.notEqual(answer.error, "");
    assert.ok(answer.error.includes("no thread"), answer.error);
  }));

// The hook runs the command file of the session whose path holds no space, as every CLI that runs its hooks through the command shell does: a line
// that holds a quoted path loses its quotes there when the install folder holds a space. The configuration names only the file's path, whole, and the
// file holds the relay's line; each hook is trusted by the recipe's hash of what the configuration names.
test("CodexCli.OnAPosixSystemTheHookAndItsHomeAreThatSystems", () =>
  withCodex({ host: "linux" }, async (rig) => {
    await rig.started();
    const dir = await rig.sessionDir(0);
    const script = await rig.written("/bvn_hook.sh");
    assert.ok(script, "the start wrote no script");
    assert.match(script, /^'.*bvn_relay.*' 'hook' '--conf' '.*bvn_relay\.json'\ncode=\$\?\ncase \$code in 0\|2\) exit \$code ;; esac\n.*exit 2\n$/s, script);
    const config = await rig.config(0);
    assert.equal(hookCommand(config), `sh '${dir}/bvn_hook.sh'`);
    assert.ok(!config.includes("bvn_hook.cmd") && !config.includes("\\config.toml"), `a Windows path in the config\n${config}`);
    assert.ok(config.includes(`${dir}/.bvn/codex_home/config.toml:pre_tool_use:0:0`), `the trust is not keyed by the config's path\n${config}`);
  }));

test("CodexCli.TheHookRunsACommandFileOfTheSession", () =>
  withCodex({}, async (rig) => {
    await rig.started();
    const dir = await rig.sessionDir(0);
    const file = await rig.written("/bvn_hook.cmd");
    assert.ok(file, "the start wrote no command file");
    assert.ok(file.startsWith("@(call)\r\n@") && file.endsWith("@exit /b 2\r\n"), JSON.stringify(file));
    assert.ok(file.includes("bvn_relay") && file.includes(`${dir}/bvn_relay.json`.replaceAll("/", B)) || file.includes(`${dir}/bvn_relay.json`), file);
    const config = await rig.config(0);
    const command = hookCommand(config);
    const path = backslashed(`${dir}/bvn_hook.cmd`);
    assert.ok(command === path || command === `"${path}"`, command);
    assert.ok(!config.includes(file.split("\r\n")[1].slice(1)), `the line runs from the command file\n${config}`);
    for (const group of givenGroups()) assert.ok(config.includes(`trusted_hash = "${recipeHash(group.snake, group.matcher, command, 0)}"`), `${group.snake}\n${config}`);
    assert.ok(pluginFacts().modes.server);
  }));
