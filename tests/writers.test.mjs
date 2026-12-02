// The writers of the library's lib folder that this plugin's start calls, one by one: the TOML text of a session's configuration and the command file
// the configuration's hooks run.
// SPDX-License-Identifier: Apache-2.0
//
// A case's module runs in the plugin's own world, imports a writer by the path the translator imports it by, and leaves the text the writer returned in
// globalThis.bvnCase (as JSON text, which the engine hands back parsed). The sources and the expected lines are raw strings: a backslash is a backslash.

import { test } from "node:test";
import assert from "node:assert/strict";

import { withCodex } from "./rig.mjs";

const raw = String.raw;
const lines = (...all) => `${all.join("\n")}\n`;

/** The TOML text the writer gives for the table built by the JavaScript expression @p table, led by the comment @p comment when it is not empty. The
 *  expression may call literal() and inline(). */
async function codexToml(engine, table, comment = "") {
  const commentArg = comment === "" ? "" : `, ${JSON.stringify(comment)}`;
  const answer = await engine.script(`import { tomlText, literal, inline } from "plugin:cli_host/lib/toml.js";\nglobalThis.bvnCase = JSON.stringify(tomlText(${table}${commentArg}));\n`);
  assert.equal(answer.error, undefined, answer.error);
  return answer.value;
}

// The configuration of a coordinator's session on a route, as the start builds it: the provider and the catalog at the top, the route's provider,
// Beethoven's server, a group of hooks for each event with the hook inside it, and the trust entries. The values the session supplies are literal
// strings, which keeps a Windows path's backslashes as they are; the words the CLI defines are basic strings. Every line is the line the start writes today.
test("CodexWriters.TheTomlWriterSpellsACoordinatorsConfiguration", () =>
  withCodex({}, async ({ engine }) => {
    const text = await codexToml(engine, raw`{
    model_provider: "bvn",
    model_catalog_json: literal("C:\\bvn_served\\s1\\.bvn\\codex_home\\models.json"),
    model_providers: { bvn: { name: "Beethoven route", base_url: literal("http://127.0.0.1:11434/v1"),
                              wire_api: "responses", env_key: literal("BVN_ROUTE_KEY") } },
    mcp_servers: { bvn: { command: literal("C:/bvn/bvn_relay.exe"),
                          args: [literal("mcp"), literal("--conf"), literal("C:/bvn_served/s1/bvn_relay.json")],
                          env_vars: ["BVN_RELAY_SESSION"] } },
    hooks: {
      PreToolUse: [{ matcher: "*", hooks: [{ type: "command", command: literal("C:\\bvn_served\\s1\\bvn_hook.cmd"),
                                             timeout: 30 }] }],
      UserPromptSubmit: [{ hooks: [{ type: "command", command: literal("C:\\bvn_served\\s1\\bvn_hook.cmd"),
                                     timeout: 30 }] }],
      state: {
        "C:\\bvn_served\\s1\\.bvn\\codex_home\\config.toml:pre_tool_use:0:0": { trusted_hash: "sha256:aa" },
        "C:\\bvn_served\\s1\\.bvn\\codex_home\\config.toml:user_prompt_submit:0:0": { trusted_hash: "sha256:bb" },
      },
    },
  }`, "Written by Beethoven for this session.");
    assert.equal(text, lines(
      "# Written by Beethoven for this session.",
      'model_provider = "bvn"',
      raw`model_catalog_json = 'C:\bvn_served\s1\.bvn\codex_home\models.json'`,
      "",
      "[model_providers.bvn]",
      'name = "Beethoven route"',
      "base_url = 'http://127.0.0.1:11434/v1'",
      'wire_api = "responses"',
      "env_key = 'BVN_ROUTE_KEY'",
      "",
      "[mcp_servers.bvn]",
      "command = 'C:/bvn/bvn_relay.exe'",
      "args = ['mcp', '--conf', 'C:/bvn_served/s1/bvn_relay.json']",
      'env_vars = ["BVN_RELAY_SESSION"]',
      "",
      "[[hooks.PreToolUse]]",
      'matcher = "*"',
      "[[hooks.PreToolUse.hooks]]",
      'type = "command"',
      raw`command = 'C:\bvn_served\s1\bvn_hook.cmd'`,
      "timeout = 30",
      "",
      "[[hooks.UserPromptSubmit]]",
      "[[hooks.UserPromptSubmit.hooks]]",
      'type = "command"',
      raw`command = 'C:\bvn_served\s1\bvn_hook.cmd'`,
      "timeout = 30",
      "",
      raw`[hooks.state.'C:\bvn_served\s1\.bvn\codex_home\config.toml:pre_tool_use:0:0']`,
      'trusted_hash = "sha256:aa"',
      "",
      raw`[hooks.state.'C:\bvn_served\s1\.bvn\codex_home\config.toml:user_prompt_submit:0:0']`,
      'trusted_hash = "sha256:bb"'));
  }));

// A configuration with no top-level key, as the served mode's start writes one with no route: the comment, a blank line, then the groups. A group whose
// event has no matcher is its header alone, its hook right under it.
test("CodexWriters.AGroupWithNoKeyOfItsOwnIsItsHeaderAlone", () =>
  withCodex({}, async ({ engine }) => {
    const text = await codexToml(engine, raw`{ hooks: {
    PreToolUse: [{ matcher: "*", hooks: [{ type: "command", command: literal("C:\\s1\\bvn_hook.cmd") }] }],
    UserPromptSubmit: [{ hooks: [{ type: "command", command: literal("C:\\s1\\bvn_hook.cmd") }] }],
  } }`, "Written by Beethoven for this session.");
    assert.equal(text, lines(
      "# Written by Beethoven for this session.",
      "",
      "[[hooks.PreToolUse]]",
      'matcher = "*"',
      "[[hooks.PreToolUse.hooks]]",
      'type = "command"',
      raw`command = 'C:\s1\bvn_hook.cmd'`,
      "",
      "[[hooks.UserPromptSubmit]]",
      "[[hooks.UserPromptSubmit.hooks]]",
      'type = "command"',
      raw`command = 'C:\s1\bvn_hook.cmd'`));
  }));

// A basic string escapes what would end it or break its line: a double quote, a backslash, a tab, a line break and any other control character.
test("CodexWriters.ABasicStringEscapesQuotesBackslashesAndControlCharacters", () =>
  withCodex({}, async ({ engine }) => {
    const text = await codexToml(engine, raw`{ said: "say \"hi\" to C:\\bvn", cut: "a\tb\nc\u0007d" }`);
    assert.equal(text, lines(raw`said = "say \"hi\" to C:\\bvn"`, raw`cut = "a\tb\nc\u0007d"`));
  }));

// A literal string cannot hold a single quote: a text that holds one is a multi-line literal string, unless it also holds three one after another or ends
// with one, and a text with a line break is a basic string.
test("CodexWriters.ALiteralThatCannotBeOneFallsBackInOrder", () =>
  withCodex({}, async ({ engine }) => {
    const text = await codexToml(engine, raw`{
    plain: literal("C:\\bvn_served\\s1\\bvn_hook.cmd"),
    quoted: literal("C:\\it's here\\bvn_hook.cmd"),
    tripled: literal("C:\\a'''b\\bvn_hook.cmd"),
    ending: literal("C:\\it'"),
    broken: literal("one\ntwo"),
  }`);
    assert.equal(text, lines(
      raw`plain = 'C:\bvn_served\s1\bvn_hook.cmd'`,
      raw`quoted = '''C:\it's here\bvn_hook.cmd'''`,
      raw`tripled = "C:\\a'''b\\bvn_hook.cmd"`,
      raw`ending = "C:\\it'"`,
      raw`broken = "one\ntwo"`));
  }));

// A server given only its program has an empty list of arguments, written on its key's line.
test("CodexWriters.AnEmptyListIsWrittenOnItsKeysLine", () =>
  withCodex({}, async ({ engine }) => {
    const text = await codexToml(engine, raw`{ mcp_servers: { bvn: {
    command: literal("C:/bvn/bvn_relay.exe"), args: [], env_vars: ["BVN_RELAY_SESSION"] } } }`);
    assert.equal(text, lines("[mcp_servers.bvn]", "command = 'C:/bvn/bvn_relay.exe'", "args = []", 'env_vars = ["BVN_RELAY_SESSION"]'));
  }));

// A key that is no plain word is quoted, so a server name holding a dot names one table and not two nested ones. A key with a backslash is a literal
// string, as the trust entries' paths are; one that also holds a single quote is a basic string.
test("CodexWriters.AKeyThatIsNoPlainWordIsQuoted", () =>
  withCodex({}, async ({ engine }) => {
    const text = await codexToml(engine, raw`{
    mcp_servers: { "bvn.tools": { command: literal("relay") } },
    hooks: { state: {
      "C:\\s1\\config.toml:pre_tool_use:0:0": { trusted_hash: "sha256:aa" },
      "C:\\it's\\config.toml:pre_tool_use:0:0": { trusted_hash: "sha256:bb" },
    } },
  }`);
    assert.equal(text, lines(
      '[mcp_servers."bvn.tools"]',
      "command = 'relay'",
      "",
      raw`[hooks.state.'C:\s1\config.toml:pre_tool_use:0:0']`,
      'trusted_hash = "sha256:aa"',
      "",
      raw`[hooks.state."C:\\it's\\config.toml:pre_tool_use:0:0"]`,
      'trusted_hash = "sha256:bb"'));
  }));

// The command file the configuration's hooks run holds the relay's line as it came, behind an @ and ended by \r\n; the Codex hook passes no argument on.
// A start with no relay line still gets its file.
test("CodexWriters.TheHookCommandFileIsTheRelaysLine", () =>
  withCodex({}, async ({ engine }) => {
    const line = raw`"C:\bvn\bvn_relay.exe" hook --conf "C:\bvn_served\s1\bvn_relay.json"`;
    const answer = await engine.script(`import { hookCommandFile } from "plugin:cli_host/lib/hook_file.js";
const line = ${JSON.stringify(line)};
globalThis.bvnCase = JSON.stringify([hookCommandFile({ hook_line: line }, false), hookCommandFile({ hook_line: line }, true), hookCommandFile(undefined, false), hookCommandFile({}, false)]);
`);
    assert.equal(answer.error, undefined, answer.error);
    assert.deepEqual(answer.value, [`@${line}\r\n`, `@${line} %1\r\n`, "@\r\n", "@\r\n"]);
  }));
