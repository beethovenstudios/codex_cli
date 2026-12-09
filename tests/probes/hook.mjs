// The probe's hook command for Codex, run (through bvn_hook.cmd) for the two events the plugin's home registers. It appends each
// input and the answer it gave to the hooks recording and answers:
//   - UserPromptSubmit: a bare additionalContext mark MARK-C<n> (n counts the prompts seen so far), in the form the plugin's own
//     cliHookReply writes it;
//   - PreToolUse (and anything else): "{}", which decides nothing (the probe's turns ask for no tool).
// Usage (written into the session's hook line by context_turns.mjs): node hook.mjs <hook_config.json>
// The config names the recording file; it holds no secret.
// SPDX-License-Identifier: Apache-2.0

import { appendFileSync, existsSync, readFileSync } from "node:fs";

const CONFIG = JSON.parse(readFileSync(process.argv[2], "utf8"));

// How many records of an event the recording holds already (a mark's number).
function countOf(event) {
  if (!existsSync(CONFIG.out)) return 0;
  return readFileSync(CONFIG.out, "utf8").split("\n").filter((text) => text.includes(`"hook_event_name":"${event}"`)).length;
}

// One answer function per event; the table is looked up by the hook's event name.
const ANSWERS = {
  UserPromptSubmit(input, n) {
    return { hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: `MARK-C${n}` } };
  },
};

try {
  const input = JSON.parse(readFileSync(0, "utf8"));
  const event = input.hook_event_name;
  const arrived = (Date.now() - CONFIG.started) / 1000;
  const n = countOf(event) + 1;
  const answer = Object.prototype.hasOwnProperty.call(ANSWERS, event) ? ANSWERS[event](input, n) : {};
  appendFileSync(CONFIG.out, JSON.stringify({ t: arrived, t_answer: (Date.now() - CONFIG.started) / 1000, n, input, answer }) + "\n");
  process.stdout.write(JSON.stringify(answer));
} catch (failure) {
  process.stderr.write(`probe hook: ${failure.message}\n`);
  appendFileSync(CONFIG.out, JSON.stringify({ fault: failure.message }) + "\n");
  process.exit(1);
}
