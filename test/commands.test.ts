/// <reference types="vite/client" />
import { describe, expect, it } from "vitest";
import raw from "../wrangler.jsonc?raw";
import { slashCommands, type SlashCommand } from "../scripts/commands";
import { parseJsonc } from "../scripts/jsonc";
import { runCommand } from "../src/commands";
import { getConfig } from "../src/config";
import { helpReply } from "../src/messages";
import { makeEnv, mockFetch, ROADMAPS } from "./helpers";

// Parsed the same way as in scripts/register-commands.mjs, so the list under
// test is the one `npm run register` would send for our wrangler.jsonc.
const vars = parseJsonc(raw).vars;

/** The "`/command`: description" lines of a help reply. */
function commandsIn(content: string | undefined): { name: string; description: string }[] {
  return (content ?? "")
    .split("\n")
    .flatMap((line) => {
      const match = line.match(/^`\/(\S+)`: (.+)$/);
      return match ? [{ name: match[1]!, description: match[2]! }] : [];
    });
}

describe("slashCommands", () => {
  for (const linking of [true, false]) {
    it(`matches /help with LINKING ${linking ? "on" : "off"}`, () => {
      const registered = slashCommands({ ...vars, LINKING: linking ? "on" : "off" });
      const listed = commandsIn(helpReply(linking).content);
      expect(listed.map((c) => c.name)).toEqual(registered.map((c) => c.name));
      for (const [i, command] of registered.entries()) {
        expect(listed[i]!.description, command.name).toBe(`${command.description}.`);
      }
    });
  }

  it("only restricts the link commands to admins in preview", () => {
    const preview = slashCommands(vars, { preview: true });
    const open = slashCommands(vars);
    expect(preview.map((c) => c.name)).toEqual(open.map((c) => c.name));
    for (const command of preview) {
      const restricted = ["link", "unlink", "me"].includes(command.name);
      expect(command.default_member_permissions, command.name).toBe(restricted ? "0" : undefined);
    }
    for (const command of open) {
      expect(command.default_member_permissions, command.name).toBeUndefined();
    }
  });

  it("stays inside Discord's limits", () => {
    const commands: SlashCommand[] = slashCommands(vars, { preview: true });
    expect(new Set(commands.map((c) => c.name)).size).toBe(commands.length);
    for (const command of commands) {
      expect(command.name, command.name).toMatch(/^[-_a-z0-9]{1,32}$/);
      expect(command.description.length, command.name).toBeGreaterThanOrEqual(1);
      expect(command.description.length, command.name).toBeLessThanOrEqual(100);
      let optionalSeen = false;
      for (const option of command.options ?? []) {
        expect(option.name, `${command.name} ${option.name}`).toMatch(/^[-_a-z0-9]{1,32}$/);
        expect(option.description.length, `${command.name} ${option.name}`).toBeGreaterThanOrEqual(1);
        expect(option.description.length, `${command.name} ${option.name}`).toBeLessThanOrEqual(100);
        if (option.required) {
          expect(optionalSeen, `${command.name} ${option.name} is required after an optional option`).toBe(false);
        } else {
          optionalSeen = true;
        }
        for (const choice of option.choices ?? []) {
          expect(choice.name.length, `${command.name} ${option.name}`).toBeGreaterThanOrEqual(1);
          expect(choice.name.length, `${command.name} ${option.name}`).toBeLessThanOrEqual(100);
          expect(choice.value.length, `${command.name} ${option.name}`).toBeLessThanOrEqual(100);
        }
      }
    }
  });

  it("runCommand answers every registered name", async () => {
    // The issues API answers with a list; search answers with an object.
    mockFetch((url) => (url.pathname.endsWith("/issues") ? [] : { total_count: 0, items: [] }));
    const env = makeEnv({ LINKING: "on", DISCORD_CLIENT_SECRET: "client-secret" });
    const cfg = getConfig(env);
    // Before the test program starts, so /leaderboard needs no GitHub call.
    const now = new Date("2026-09-01T10:00:00Z");
    for (const command of slashCommands(vars)) {
      const options = command.name === "checkin" ? [{ name: "roadmap", value: ROADMAPS[0]!.id }] : undefined;
      const reply = await runCommand({ name: command.name, options }, { id: "42", name: "Ada" }, env, cfg, now);
      // Some replies are embeds only, with no content line.
      const answered = reply.content ?? JSON.stringify(reply.embeds ?? []);
      expect(answered, command.name).toBeTruthy();
      expect(answered, command.name).not.toContain("I don't know that command.");
      expect(answered, command.name).not.toContain("Something went wrong");
    }
  });
});
