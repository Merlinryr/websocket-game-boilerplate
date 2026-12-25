import { createInterface } from "node:readline";
import { parseArgs } from "node:util";
import { HELP, load, NAMES, run, start } from "./console.ts";
import { runOnline } from "./online.ts";

const { values: { as, bot, online, name, url, token }, positionals: [scenario] } = parseArgs({
  allowPositionals: true,
  options: {
    as: { type: "string" },
    bot: { type: "string", multiple: true, default: [] },
    online: { type: "string" },
    name: { type: "string" },
    url: { type: "string" },
    token: { type: "string" },
  },
});

if (online !== undefined) await runOnline({ code: online, name, url, token });
else await playOffline();

async function playOffline() {
  const seats = [as ?? "ana", ...bot].map((entry) => NAMES.indexOf(entry.split(":")[0]!) + 1);
  const session = scenario ? load(scenario, as ? undefined : (event) => console.log(event.type)) : start(Math.max(3, ...seats));
  for (const line of [...(as ? [`playas ${as}`] : []), ...bot.map((entry) => `bot ${entry.replace(":", " ")}`)]) {
    const output = run(session, line, true);
    if (output) console.log(output);
  }
  console.log(`\n${scenario ? "Type help for the commands." : HELP}\n\n${run(session, "")}`);

  const input = createInterface({ input: process.stdin, output: process.stdout, prompt: "\n> " });
  input.prompt();
  for await (const line of input) {
    if (line.trim() === "quit") break;
    try {
      console.log(run(session, line));
    } catch (error) {
      console.log(`✗ ${(error as Error).message}`);
    }
    input.prompt();
  }
  input.close();
}
