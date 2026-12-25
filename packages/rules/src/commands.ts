import { CHOICES, type Choice, type Command } from "./types.ts";

/** Shared parser for scenario replay and the terminal CLI. */
export function parseRuleCommand(verb: string, args: string[]): Command {
  switch (verb) {
    case "choose": {
      const choice = args[0] as Choice | undefined;
      if (!choice || !(CHOICES as readonly string[]).includes(choice)) {
        throw new Error(`Write: choose ${CHOICES.join("|")}`);
      }
      return { type: "choose", choice };
    }
    case "ready": return { type: "ready" };
    case "unready": return { type: "unready" };
    default: throw new Error(`Unknown command "${verb}"`);
  }
}
