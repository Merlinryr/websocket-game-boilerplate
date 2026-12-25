import { createDevServer } from "./devServer.ts";
import { networkEnv } from "./network.ts";

const { port, baseUrl } = await createDevServer({ ...networkEnv(), host: "0.0.0.0" });

console.log(`
  Game Boilerplate (Signal & Roll)

  Main screen   http://localhost:${port}/
  Phones        ${baseUrl}/phone/
  Table         http://localhost:${port}/table
`);
