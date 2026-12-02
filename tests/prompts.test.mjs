// The plugin's own prompt sections and its provider limit.
// SPDX-License-Identifier: Apache-2.0

import { test } from "node:test";
import assert from "node:assert/strict";

import { pluginText } from "./rig.mjs";

/** The section @p id of the prompt file: its attributes and its text; undefined when the file has none. */
function section(xml, id) {
  const found = new RegExp(`<bvn-section id="${id.split(".").join("[.]")}"([^>]*)>([^]*?)</bvn-section>`).exec(xml);
  return found === null ? undefined : { attributes: found[1], text: found[2].replace(/<[^>]+>/g, "") };
}

// The prompt a Codex agent is given is told redactions may appear while redaction is on: its section has a `.redaction` sibling, carried only by the book
// that holds the tag, whose words name the stand-in labels such as [GIVEN_1]; the agent's own words stay free of them.
test("RedactionRoleNotes.EveryCliPromptIsToldRedactionsMayAppearWhileRedactionIsOn/codex_agent", () => {
  const xml = pluginText("prompts/system/codex_cli.en.xml");
  const body = section(xml, "codex_cli.base_instructions");
  const note = section(xml, "codex_cli.base_instructions.redaction");
  assert.ok(body, "the section 'codex_cli.base_instructions' is missing");
  assert.ok(note, "the file has no section 'codex_cli.base_instructions.redaction'");
  assert.match(note.attributes, /tags="redaction"/);
  assert.ok(note.text.includes("[GIVEN_1]"), note.text);
  assert.ok(!body.text.includes("[GIVEN_1]"), "the agent's own words carry the note while redaction is off");
  return Promise.resolve();
});

// A CLI's own login is the user's paid subscription: the plugin's own configuration names a number for it, so no subscription is left uncut.
test("ProvidedRoutes.EveryProductCliLoginHasANumber/codex_cli", () => {
  const ini = pluginText("config/config.ini");
  assert.match(ini, /^\[provider_at_once\]/m);
  const found = /^plugin:codex_cli\s*=\s*(\d+)\s*$/m.exec(ini);
  assert.ok(found, "the plugin's config.ini leaves the login of codex_cli uncut");
  assert.ok(Number(found[1]) >= 1);
  return Promise.resolve();
});
