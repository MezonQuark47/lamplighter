import { beforeEach, expect, test } from "vitest";
import type { Hex } from "viem";
import { type Contract, Tron, TRX, same } from "./tron.ts";

const NOWHERE = "0x0000000000000000000000000000000000000000";
const page = (name: string, work: Hex = NOWHERE) => [name, `${name} on TRON`, "https://example.org", work];

let tron: Tron;
let builders: Contract;
let ada: Hex;
let ben: Hex;

beforeEach(async () => {
  tron = await Tron.start();
  [ada, ben] = [await tron.person(), await tron.person()];
  builders = await tron.deploy("Builders", ada);
});

test("a builder opens one page and is found by account", async () => {
  await builders.send(ada, "open", page("The Wall"));
  await builders.send(ben, "open", page("The Bell"));
  expect(await builders.view("count")).toBe(2n);
  expect(await builders.view("idOf", [ben])).toBe(2n);
  await expect(builders.send(ada, "open", page("Again"))).rejects.toThrow("AlreadyOpen");
});

test("a page needs real words and a real contract", async () => {
  await expect(builders.send(ada, "open", page("A"))).rejects.toThrow("BadText");
  await expect(builders.send(ada, "open", page("A".repeat(41)))).rejects.toThrow("BadText");
  await expect(builders.send(ada, "open", ["Name", "", "", NOWHERE])).rejects.toThrow("BadText");
  await expect(builders.send(ada, "open", page("The Wall", ben))).rejects.toThrow("NotAContract");
  await builders.send(ada, "open", page("The Wall", builders.address));
});

test("nobody but the owner changes a page", async () => {
  await builders.send(ada, "open", page("The Wall"));
  await builders.send(ada, "edit", page("The Long Wall"));
  await expect(builders.send(ben, "edit", page("Mine now"))).rejects.toThrow("NoPage");
  await expect(builders.send(ben, "say", ["hello"])).rejects.toThrow("NoPage");
  const [found] = await builders.view("pages", [1n, 10n, ada]);
  expect(found.builder.name).toBe("The Long Wall");
  expect(same(found.builder.account, ada)).toBe(true);
});

test("pages come back in slices, also past the end", async () => {
  for (let i = 1; i <= 5; i++) await builders.send(await tron.person(), "open", page(`Builder ${i}`));
  const names = async (from: bigint, most: bigint) => (await builders.view("pages", [from, most, ada])).map((p: any) => p.builder.name);
  expect(await names(1n, 2n)).toEqual(["Builder 1", "Builder 2"]);
  expect(await names(4n, 10n)).toEqual(["Builder 4", "Builder 5"]);
  expect(await names(6n, 10n)).toEqual([]);
  expect(await names(0n, 10n)).toEqual([]);
});

test("backing is whatever TRON says is lent at this moment", async () => {
  await builders.send(ada, "open", page("The Wall"));
  const [cem, dia] = [await tron.person(), await tron.person()];
  await tron.stake(cem, 5_000n * TRX);
  await tron.stake(dia, 5_000n * TRX);
  await tron.lend(cem, ada, 1_200n * TRX);
  await tron.lend(dia, ada, 300n * TRX);
  expect(await builders.view("lentTo", [1n])).toBe(1_500n * TRX);
  expect(await builders.view("lentBy", [1n, dia])).toBe(300n * TRX);
  expect(await builders.view("shares", [1n, [cem, dia, ben]])).toEqual([1_200n * TRX, 300n * TRX, 0n]);
  expect((await builders.view("pages", [1n, 1n, dia]))[0].yours).toBe(300n * TRX);

  await tron.callBack(cem, ada, 1_200n * TRX);
  expect(await builders.view("lentTo", [1n])).toBe(300n * TRX);
  expect(await builders.view("lentBy", [1n, cem])).toBe(0n);
  expect(await tron.balance(builders.address)).toBe(0n);
});

test("a builder's own stake is not somebody lighting the lamp", async () => {
  await builders.send(ada, "open", page("The Wall"));
  await builders.send(ada, "offer", [[100n * TRX], ["Your notes glow"]]);
  await tron.stake(ada, 5_000n * TRX);
  expect(await builders.view("lentTo", [1n])).toBe(0n);
  expect(await builders.view("lentBy", [1n, ada])).toBe(0n);
  expect(await builders.view("tierOf", [1n, ada])).toBe(0n);
  expect((await builders.view("pages", [1n, 1n, ada]))[0].yours).toBe(0n);
});

test("promises rise, and a tier goes with the energy", async () => {
  await builders.send(ada, "open", page("The Wall"));
  await expect(builders.send(ada, "offer", [[100n * TRX, 100n * TRX], ["a", "b"]])).rejects.toThrow("BadPerks");
  await expect(builders.send(ada, "offer", [[100n * TRX], ["a", "b"]])).rejects.toThrow("BadPerks");
  await expect(builders.send(ada, "offer", [[TRX - 1n], ["a"]])).rejects.toThrow("BadPerks");
  await expect(builders.send(ada, "offer", [[1n, 2n, 3n, 4n].map((n) => n * TRX), ["a", "b", "c", "d"]])).rejects.toThrow("BadPerks");
  await builders.send(ada, "offer", [[100n * TRX, 1_000n * TRX], ["Your notes glow", "Your name on the wall"]]);

  const cem = await tron.person();
  await tron.stake(cem, 2_000n * TRX);
  const tier = () => builders.view("tierOf", [1n, cem]);
  expect(await tier()).toBe(0n);
  await tron.lend(cem, ada, 100n * TRX);
  expect(await tier()).toBe(1n);
  await tron.lend(cem, ada, 900n * TRX);
  expect(await tier()).toBe(2n);
  await tron.callBack(cem, ada, 1_000n * TRX);
  expect(await tier()).toBe(0n);

  await builders.send(ada, "offer", [[], []]);
  expect((await builders.view("pages", [1n, 1n, ada]))[0].perks).toEqual([]);
});

test("news moves the date of the last word", async () => {
  await builders.send(ada, "open", page("The Wall"));
  tron.wait(3_600);
  const { events } = await builders.send(ada, "say", ["Notes can be 140 characters now."]);
  expect(events).toEqual([{ name: "News", args: { id: 1n, text: "Notes can be 140 characters now." } }]);
  expect((await builders.view("pages", [1n, 1n, ada]))[0].builder.spoke).toBe(tron.now);
  await expect(builders.send(ada, "say", ["x".repeat(281)])).rejects.toThrow("BadText");
});

test("a contract cannot open a page, because nobody could lend it energy", async () => {
  const robot = await tron.deploy("Wall", ada, [builders.address]);
  await expect(builders.send(robot.address, "open", page("Robot"), 0n, ada)).rejects.toThrow("OnlyPlainAccounts");
  await tron.stake(ben, 100n * TRX);
  expect(await tron.lend(ben, robot.address, 100n * TRX)).toBe(false);
});
