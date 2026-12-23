import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

// TRON ships its own Solidity compiler: plain solc does not know freezebalancev2, vote or resourceV2.
const VERSION = "0.8.24";
const SHA256 = "527b5363b50eee33b9d45a1619ccd3511e6304637867135396969ac93bc67116";
const SOURCE = `https://github.com/tronprotocol/solidity/releases/download/tv_${VERSION}/soljson.js`;

const root = fileURLToPath(new URL("..", import.meta.url));
const cache = `${root}node_modules/.cache/tron-solc`;
const require = createRequire(import.meta.url);

export interface Artifact {
  abi: unknown[];
  bytecode: string;
  runtime: string;
}

async function compiler(): Promise<(input: string) => string> {
  const file = `${cache}/soljson-${VERSION}.cjs`;
  if (!existsSync(file)) {
    console.log(`Fetching TRON's Solidity ${VERSION}`);
    const response = await fetch(SOURCE);
    if (!response.ok) throw new Error(`${SOURCE} answered ${response.status}`);
    mkdirSync(cache, { recursive: true });
    writeFileSync(file, Buffer.from(await response.arrayBuffer()));
  }
  const found = createHash("sha256").update(readFileSync(file)).digest("hex");
  if (found !== SHA256) throw new Error(`The compiler in ${file} is not the published one, delete it and try again`);
  const compile = require(file).cwrap("solidity_compile", "string", ["string", "number", "number"]);
  return (input) => compile(input, 0, 0);
}

export async function compile(): Promise<Record<string, Artifact>> {
  const run = await compiler();
  const files = readdirSync(`${root}contracts`).filter((name) => name.endsWith(".sol"));
  const input = {
    language: "Solidity",
    sources: Object.fromEntries(files.map((name) => [name, { content: readFileSync(`${root}contracts/${name}`, "utf8") }])),
    settings: {
      optimizer: { enabled: true, runs: 200 },
      evmVersion: "shanghai",
      outputSelection: { "*": { "*": ["abi", "evm.bytecode.object", "evm.deployedBytecode.object"] } },
    },
  };
  const output = JSON.parse(run(JSON.stringify(input)));
  const problems = (output.errors ?? []) as { severity: string; formattedMessage: string }[];
  for (const problem of problems) console.error(problem.formattedMessage);
  if (problems.some((problem) => problem.severity === "error")) throw new Error("The contracts do not compile");

  const artifacts: Record<string, Artifact> = {};
  for (const file of files) {
    for (const [name, contract] of Object.entries<any>(output.contracts[file])) {
      artifacts[name] = {
        abi: contract.abi,
        bytecode: contract.evm.bytecode.object,
        runtime: contract.evm.deployedBytecode.object,
      };
    }
  }
  return artifacts;
}

if (import.meta.main) {
  const artifacts = await compile();
  mkdirSync(`${root}build`, { recursive: true });
  for (const [name, artifact] of Object.entries(artifacts)) {
    writeFileSync(`${root}build/${name}.json`, JSON.stringify(artifact, null, 1) + "\n");
    console.log(`${name.padEnd(10)} ${artifact.runtime.length / 2} bytes`);
  }
  const lines = Object.entries(artifacts).map(([name, { abi }]) => `export const ${name.toLowerCase()} = ${JSON.stringify(abi)} as const;\n`);
  writeFileSync(`${root}web/src/abi.ts`, "// Written by tools/compile.ts.\n" + lines.join(""));
}
