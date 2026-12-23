import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Hex } from "viem";
import { generatePrivateKey } from "viem/accounts";
import { bell, builders, pool, wall } from "../web/src/abi.ts";
import { GUESTS, guestKey } from "../web/src/guests.ts";
import nile from "../web/src/nile.json" with { type: "json" };
import { type Signer, TRX, Tron, toBase58 } from "../web/src/tron.ts";
import { bankers, deploy, signer } from "./lib.ts";

// Builds the street on a network and moves the first three builders in.
//   node tools/street.ts local     on the node that `npm run node` starts, with people to try the site as
//   node tools/street.ts nile      on the Nile test network, with throwaway keys kept in .keys/
// Once the street stands on Nile, running it again turns whatever test TRX the keeper has received since into light.

const place = process.argv[2];
if (place !== "local" && place !== "nile") throw new Error("Say where: local or nile");
const local = place === "local";
const root = fileURLToPath(new URL("..", import.meta.url));
const tron = new Tron(local ? "http://localhost:9090" : "https://nile.trongrid.io");
if (!local) tron.settle = 1_500;

const ROLES = ["keeper", "mason", "ringer", "sponsor"] as const;
type Role = (typeof ROLES)[number];

function throwaway(): Record<Role, Hex> {
  const file = `${root}.keys/${place}.json`;
  if (!existsSync(file)) {
    mkdirSync(`${root}.keys`, { recursive: true });
    writeFileSync(file, JSON.stringify(Object.fromEntries(ROLES.map((role) => [role, generatePrivateKey()])), null, 2));
  }
  return JSON.parse(readFileSync(file, "utf8"));
}

const keys = local ? (Object.fromEntries(ROLES.map((role) => [role, generatePrivateKey()])) as Record<Role, Hex>) : throwaway();
const { keeper, mason, ringer, sponsor } = Object.fromEntries(ROLES.map((role) => [role, signer(keys[role])])) as Record<Role, Signer>;

const give = (from: Signer, to: Signer, trx: number) => tron.act(from, "/wallet/createtransaction", { to_address: "41" + to.address.slice(2), amount: trx * Number(TRX) });

/** Who gets how much of the light, in whole TRX. The first two houses need the most, because visitors use them. */
const spread = (trx: number) => {
  const [wall, bell, street, pool] = [0.24, 0.14, 0.02, 0.6].map((part) => Math.floor(trx * part)) as [number, number, number, number];
  return { wall, bell, street, pool };
};
let light: ReturnType<typeof spread>;
const lend = (from: Signer, to: Signer, trx: number) => tron.lend(from, to.address, BigInt(trx) * TRX);

let bank = keeper;
if (local) {
  const rich = await bankers(tron.url);
  bank = rich[0];
  // On an empty network a single TRX would make a day's energy for a whole town. Stake until it makes what it makes on Nile.
  if ((await tron.resources(bank.address)).perTrx > 100) {
    for (const whale of rich) {
      await tron.stake(whale, ((await tron.account(whale.address)).balance * 82n) / 100n);
    }
  }
  await give(bank, keeper, 200_000);
  light = spread(100_000);
} else {
  const { balance } = await tron.account(keeper.address);
  // Building burns about 600 test TRX and leaves a little with everybody. The rest is staked and becomes light.
  const stands = Boolean(nile.street);
  light = spread(Number(balance / TRX) - (stands ? 60 : 800));
  if (balance < (stands ? 150n : 1_500n) * TRX) {
    console.log(`Send at least ${stands ? "100" : "1,500"} test TRX to ${toBase58(keeper.address)} (faucet: https://nileex.io/join/getJoinPage) and run this again.`);
    process.exit(1);
  }
  if (stands) await more();
}

/** More light for the street that stands already. */
async function more(): Promise<never> {
  const thePool = nile.pool as Hex;
  await give(keeper, sponsor, light.pool + 10); // and what the next line burns
  await tron.write(sponsor, pool, thePool, "fund", [], { value: BigInt(light.pool) * TRX });
  await tron.stake(keeper, BigInt(light.wall + light.bell) * TRX);
  await lend(keeper, mason, light.wall);
  await lend(keeper, ringer, light.bell);
  const { next } = await tron.read(pool, thePool, "table", []);
  const wait = Math.ceil(Number(next) - Date.now() / 1000);
  if (wait > 0) console.log(`The pool lends its part at the next split, in ${Math.ceil(wait / 60)} minutes. Anybody can press the button.`);
  else await tron.write(keeper, pool, thePool, "split");
  console.log(`${light.wall + light.bell + light.pool} TRX more light`);
  process.exit(0);
}

const rest = local ? 600 : 3600;
await give(keeper, mason, 100 + light.street);
await give(keeper, ringer, 80);
await give(keeper, sponsor, 90 + light.pool);

// The validator that keeps the least for itself, among those that make blocks.
const { witnesses } = await tron.post("/wallet/listwitnesses", {});
const candidates = await Promise.all(
  witnesses.filter((entry: any) => entry.isJobs).slice(0, 12).map(async (entry: any) => ({ address: entry.address, keeps: (await tron.post("/wallet/getBrokerage", { address: entry.address })).brokerage ?? 100 })),
);
candidates.sort((a, b) => a.keeps - b.keeps);
const validator: Hex = `0x${candidates[0]!.address.slice(2)}`;
console.log(`Voting for ${toBase58(validator)}, which keeps ${candidates[0]!.keeps}%`);

const street = await deploy(tron, keeper, "Builders", [], true);
const theWall = await deploy(tron, mason, "Wall", [street], true);
const theBell = await deploy(tron, ringer, "Bell", [], true);
const thePool = await deploy(tron, keeper, "Pool", [street, sponsor.address, keeper.address, validator, BigInt(rest)], false);

// The first ring of a new bell takes half as much energy again as the later ones. Its builder pays for that one.
await tron.write(ringer, bell, theBell, "ring");

const open = async (who: Signer, name: string, line: string, work: Hex, least: number, reward: string) => {
  await tron.write(who, builders, street, "open", [name, line, "", work]);
  await tron.write(who, builders, street, "offer", [[BigInt(least) * TRX], [reward]]);
};
await open(mason, "The Wall", "Leave a note on a wall in the rain. The whole town can read it, and it costs you nothing.", theWall, 100, "Your notes are written in gold");
await open(ringer, "The Bell", "Ring it, and everybody on the street hears it.", theBell, 100, "Your name is called when you ring");
await open(keeper, "Lamplighter", "This street itself. The brighter its lamp, the less new builders pay to open a page here.", street, 100, "Our thanks, and a street that keeps growing");
await tron.write(mason, builders, street, "say", ["The wall is up. Notes can be 140 characters long."]);

// The first lights. The mason lights the street itself, because TRON lets nobody lend to themselves.
await tron.stake(keeper, BigInt(light.wall + light.bell) * TRX);
await lend(keeper, mason, light.wall);
await lend(keeper, ringer, light.bell);
await tron.stake(mason, BigInt(light.street) * TRX);
await lend(mason, keeper, light.street);
await tron.write(sponsor, pool, thePool, "fund", [], { value: BigInt(light.pool) * TRX });
for (const id of [1n, 2n, 3n]) await tron.write(sponsor, pool, thePool, "seat", [id]);
await tron.write(keeper, pool, thePool, "split");

// Guests get one sun each, which is all it takes for an account to exist.
for (let i = 0; i < GUESTS; i += 10) {
  await Promise.all(Array.from({ length: Math.min(10, GUESTS - i) }, async (_, k) => {
    const guest = signer(guestKey(i + k));
    if (!(await tron.account(guest.address)).exists) await give(keeper, guest, 0.000001);
  }));
}
await tron.write(signer(guestKey(0)), wall, theWall, "write", ["I own one millionth of a TRX, and here I am."], { most: 0n });

const deployed = { street, pool: thePool, wall: theWall, bell: theBell };
if (local) {
  const people = [generatePrivateKey(), generatePrivateKey()];
  await give(bank, signer(people[0]), 25_000);
  await give(bank, signer(people[1]), 0.000001);
  mkdirSync(`${root}web/public`, { recursive: true });
  // 0: somebody with TRX, 1: somebody with none, 2: the mason, 3: the sponsor
  writeFileSync(`${root}web/public/local.json`, JSON.stringify({ ...deployed, keys: [...people, keys.mason, keys.sponsor] }, null, 2) + "\n");
} else {
  writeFileSync(`${root}web/src/nile.json`, JSON.stringify(deployed, null, 2) + "\n");
}
console.log(Object.entries(deployed).map(([name, address]) => `${name.padEnd(7)} ${toBase58(address)}`).join("\n"));
process.exit(0);
