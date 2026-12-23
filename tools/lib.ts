import { type Hex, encodeDeployData } from "viem";
import { generatePrivateKey, privateKeyToAddress, sign } from "viem/accounts";
import { type Signer, type Tron, pause, toBase58 } from "../web/src/tron.ts";
import { type Artifact, compile } from "./compile.ts";

export function signer(key: Hex = generatePrivateKey()): Signer {
  return {
    address: privateKeyToAddress(key).toLowerCase() as Hex,
    sign: async (transaction) => ({ ...transaction, signature: [(await sign({ hash: `0x${transaction.txID}`, privateKey: key, to: "hex" })).slice(2)] }),
  };
}

/** The rich accounts of the test node. A node that has just been started needs half a minute, so wait for it. */
export async function bankers(url: string): Promise<[Signer, ...Signer[]]> {
  for (let i = 0; i < 80; i++) {
    const found = await fetch(`${url}/admin/accounts-json`).then((answer) => answer.json()).catch(() => null);
    if (found?.privateKeys?.length) return found.privateKeys.map((key: string) => signer(`0x${key}`));
    await pause(1500);
  }
  throw new Error(`No TRON node answers at ${url}. Start one with: npm run node`);
}

let artifacts: Record<string, Artifact> | undefined;

/** `builderPays`: whether the account that deploys also pays the energy of everybody who uses the contract. */
export async function deploy(tron: Tron, from: Signer, name: string, args: readonly unknown[], builderPays: boolean): Promise<Hex> {
  artifacts ??= await compile();
  const { abi, bytecode } = artifacts[name]!;
  const { created, energy } = await tron.act(from, "/wallet/deploycontract", {
    name,
    abi: JSON.stringify(abi),
    bytecode: encodeDeployData({ abi, bytecode: `0x${bytecode}`, args } as any).slice(2),
    fee_limit: 1_000_000_000,
    consume_user_resource_percent: builderPays ? 0 : 100,
    origin_energy_limit: 10_000_000,
  });
  console.log(`${name} is at ${toBase58(created!)}, ${energy.toLocaleString("en")} energy`);
  return created!;
}
