import { execFileSync } from "node:child_process";
import { bell, builders, pool, wall } from "../web/src/abi.ts";
import { type Note, hide, shown } from "../web/src/notes.ts";
import { ChainError, NOBODY, TRX, Tron, type Signer, fromBase58, toBase58 } from "../web/src/tron.ts";
import { bankers, deploy, signer } from "./lib.ts";

// The whole story on java-tron itself, running on this computer: `npm run node` first, then `npm run e2e`.

const url = "http://localhost:9090";
const DAY = 86_400;
const tron = new Tron(url);
const [bank] = await bankers(url);

/** Everybody in the story starts with a new account, so an earlier run cannot help this one along. */
async function person(sun: bigint): Promise<Signer> {
  const who = signer();
  await tron.act(bank, "/wallet/createtransaction", { to_address: "41" + who.address.slice(2), amount: Number(sun) });
  return who;
}
const [keeper, mason, ringer, sponsor, fan, other] = await Promise.all([1_000n, 1_000n, 1_000n, 100_000n, 400_000n, 1_000n].map((trx) => person(trx * TRX)));

let failed = 0;
function check(what: string, good: boolean, seen: unknown = "") {
  console.log(`${good ? "ok  " : "FAIL"} ${what}${good ? "" : `  (${typeof seen === "bigint" ? seen : JSON.stringify(seen, (_, v) => (typeof v === "bigint" ? String(v) : v))})`}`);
  if (!good) failed++;
}
async function refused(what: string, attempt: Promise<unknown>, why: string) {
  const message = await attempt.then(() => "it went through", (error) => (error instanceof ChainError ? error.message : String(error)));
  check(what, message.includes(why), message);
}
// Somewhere else than in Docker? Say how to get a shell there: LAMPLIGHTER_SHELL="wsl -d lamplighter-node --"
const [shell, ...into] = (process.env.LAMPLIGHTER_SHELL ?? "docker exec lamplighter-node").split(" ");
const inNode = (command: string) => execFileSync(shell!, [...into, "sh", "-c", command], { encoding: "utf8" });
let ahead = Number(inNode("cat /tmp/clock 2>/dev/null || echo 0"));
/** Move the node's clock. It makes a block only when there is something to put in it, so ask for one. */
async function later(seconds: number) {
  inNode(`echo ${(ahead += seconds)} > /tmp/clock`);
  await tron.post("/tre", { jsonrpc: "2.0", id: 1, method: "tre_mine", params: [{ blocks: 1 }] });
}
const near = (a: bigint, b: bigint, room = 3n * TRX) => a - b <= room && b - a <= room;
const validator = `0x${(await tron.post("/wallet/listwitnesses", {})).witnesses[0].address.slice(2)}` as const;

check("addresses survive the trip to T… and back", fromBase58(toBase58(fan!.address)) === fan!.address);

const street = await deploy(tron, keeper!, "Builders", [], true);
const [theWall, theBell, thePool] = await Promise.all([
  deploy(tron, mason!, "Wall", [street], true),
  deploy(tron, ringer!, "Bell", [], true),
  deploy(tron, keeper!, "Pool", [street, sponsor!.address, keeper!.address, validator, BigInt(DAY)], false),
]);

await Promise.all([
  tron.write(mason!, builders, street, "open", ["The Wall", "Write on it for free", "https://example.org", theWall]),
  tron.write(ringer!, builders, street, "open", ["The Bell", "Ring it for free", "", theBell]),
]);
await tron.write(mason!, builders, street, "offer", [[1_000n * TRX], ["Your notes glow"]]);
const id = async (who: Signer) => tron.read(builders, street, "idOf", [who.address]);
const [wallId, bellId] = [await id(mason!), await id(ringer!)];
const lent = (page: bigint) => tron.read(builders, street, "lentTo", [page]);
const terms = await tron.terms(theWall);
check("the node says who pays for the wall", terms?.deployer === mason!.address && terms.userPays === 0, terms);

// A visitor who owns one sun. The account has to exist, that is all TRON asks.
const visitor = await person(1n);
await refused("with the lamp out a visitor without TRX cannot write", tron.write(visitor, wall, theWall, "write", ["hello?"], { most: 0n }), "Not enough energy");

await tron.stake(fan!, 300_000n * TRX);
const { bandwidth: _, ...home } = await tron.account(fan!.address);
check("staking keeps the TRX in the fan's own account", home.free === 300_000n * TRX, home);
await tron.vote(fan!, [{ who: validator, count: 300_000 }]);
await tron.lend(fan!, mason!.address, 40_000n * TRX);
await tron.lend(fan!, ringer!.address, 10_000n * TRX);
check("the loan shows on the page at once", (await lent(wallId)) === 40_000n * TRX, await lent(wallId));
const [page] = await tron.read(builders, street, "pages", [wallId, 1n, fan!.address]);
check("the page knows what is yours", page!.yours === 40_000n * TRX, page!.yours);
await tron.stake(mason!, 100n * TRX);
const own = await tron.read(builders, street, "lentBy", [wallId, mason!.address]);
check("a builder's own stake is not a loan", own === 0n && (await lent(wallId)) === 40_000n * TRX, own);
check("lending does not touch the votes", (await tron.account(fan!.address)).votes[0]?.count === 300_000);
check("the node lists who lends", (await tron.lenders(mason!.address)).includes(fan!.address));

const note = await tron.write(visitor, wall, theWall, "write", ["Written by somebody with no TRX."], { most: 0n });
check("the visitor writes, the builder's energy pays all of it", note.byBuilder === note.energy && note.burned === 0 && note.energy > 0, note);
check("the visitor still owns one sun", (await tron.account(visitor.address)).balance === 1n);
console.log(`     a first note costs ${note.energy.toLocaleString("en")} energy`);
const ring = await tron.write(visitor, bell, theBell, "ring", [], { most: 0n });
console.log(`     a first ring costs ${ring.energy.toLocaleString("en")} energy`);
await refused("a second note has to wait", tron.write(visitor, wall, theWall, "write", ["again"], { most: 0n }), "Wait");
const glow = await tron.write(fan!, wall, theWall, "write", ["From somebody who lights the wall."], { most: 0n });
check("a fan's note is paid by the lamp too", glow.byBuilder === glow.energy, glow);
const notes = await tron.events<Note>(theWall, "Wrote");
check("the notes can be read back, with the tier of the writer", notes[0]?.args.lamp === "1" && notes[1]?.args.lamp === "0" && notes[1].args.text === "Written by somebody with no TRX.", notes);
await tron.write(mason!, wall, theWall, "write", [hide([note.id])]);
const wrote = await tron.events<Note>(theWall, "Wrote");
const kept = shown(wrote, wrote[0]!.args.who);
check("the wall's builder takes a note off the site", kept.length === 1 && kept[0]!.id === glow.id, kept);

await tron.write(sponsor!, pool, thePool, "fund", [], { value: 90_000n * TRX });
await tron.write(sponsor!, pool, thePool, "seat", [wallId]);
await tron.write(sponsor!, pool, thePool, "seat", [bellId]);
await refused("nobody but the sponsor takes the stake out", tron.write(other!, pool, thePool, "leave", [TRX]), "OnlySponsor");
const split = await tron.write(other!, pool, thePool, "split");
console.log(`     a split between two costs ${split.energy.toLocaleString("en")} energy`);
let table = await tron.read(pool, thePool, "table", []);
check("four times the backing, twice the energy", near(table.seats[0]!.lent, 60_000n * TRX) && near(table.seats[1]!.lent, 30_000n * TRX), table);
check("the pool votes with all of its stake", (await tron.account(thePool)).votes[0]?.count === 90_000);
await refused("a second split has to wait", tron.write(other!, pool, thePool, "split"), "TooSoon");

// Votes count from the next round of the network on (five minutes here), and pay when that round is over.
for (let round = 0; round < 3; round++) await later(301);
table = await tron.read(pool, thePool, "table", []);
check("the pool's votes earn something", table.rewards > 0n, table);
const had = await Promise.all([mason!, ringer!, keeper!].map(async (who) => (await tron.account(who.address)).balance));

await tron.callBack(fan!, mason!.address, 40_000n * TRX);
check("the fan takes the energy back without asking anybody", (await lent(wallId)) === table.seats[0]!.lent, await lent(wallId));
await tron.write(other!, pool, thePool, "look");
await later(DAY);
await tron.write(other!, pool, thePool, "split");
table = await tron.read(pool, thePool, "table", []);
check("the pool follows the public", table.seats[0]!.lent < 2n * TRX && table.seats[1]!.lent > 89_990n * TRX, table);
const got = await Promise.all([mason!, ringer!, keeper!].map(async (who, i) => (await tron.account(who.address)).balance - had[i]!));
check("the rewards went to the lit builder and five per cent to the keeper", got[1]! > 0n && got[0]! < got[1]! / 1000n && near(got[2]! * 19n, got[0]! + got[1]!, 100n), got);

await tron.write(sponsor!, pool, thePool, "leave", [90_000n * TRX]);
table = await tron.read(pool, thePool, "table", []);
check("the sponsor calls everything back", table.staked === 0n && table.seats.every((seat) => seat.lent === 0n), table);
const leaving = await tron.account(thePool);
check("the TRX is on its way out", leaving.unstaking[0]?.amount === 90_000n * TRX, leaving);
await refused("it cannot be taken before the network lets it go", tron.write(sponsor!, pool, thePool, "take"), "NothingYet");
await later(DAY);
const poor = (await tron.account(sponsor!.address)).balance;
await tron.write(other!, pool, thePool, "take");
check("a day later the sponsor has every TRX back", (await tron.account(sponsor!.address)).balance - poor === 90_000n * TRX);

await tron.callBack(fan!, ringer!.address, 10_000n * TRX);
await tron.unstake(fan!, 300_000n * TRX);
await later(DAY);
await tron.withdraw(fan!);
check("so has the fan", (await tron.account(fan!.address)).balance > 399_990n * TRX, (await tron.account(fan!.address)).balance);
await refused("a page that is not there stays not there", tron.read(builders, street, "lentTo", [99n]), "NoPage");
check("nobody lends to nobody", (await tron.read(builders, street, "lentBy", [wallId, NOBODY])) === 0n);

console.log(failed ? `\n${failed} checks failed` : "\nAll of it works on java-tron.");
process.exit(failed ? 1 : 0);
