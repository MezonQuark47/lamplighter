import { beforeEach, expect, test } from "vitest";
import type { Hex } from "viem";
import { type Contract, DAY, Tron, TRX } from "./tron.ts";

const NOWHERE = "0x0000000000000000000000000000000000000000";
const REST = 7 * DAY;

let tron: Tron;
let builders: Contract;
let pool: Contract;
let sponsor: Hex;
let keeper: Hex;
let validator: Hex;
let anyone: Hex;
let fan: Hex;
let account: Hex[];

/** Three builders with a page each. The fan has plenty of staked TRX and backs nobody yet. */
beforeEach(async () => {
  tron = await Tron.start();
  [sponsor, keeper, anyone, fan] = [await tron.person(10_000_000n), await tron.person(0n), await tron.person(), await tron.person()];
  validator = await tron.candidate();
  builders = await tron.deploy("Builders", anyone);
  account = [];
  for (const name of ["The Wall", "The Bell", "The Well"]) {
    const builder = await tron.person(0n);
    await builders.send(builder, "open", [name, "A line about it", "", NOWHERE]);
    account.push(builder);
  }
  pool = await tron.deploy("Pool", anyone, [builders.address, sponsor, keeper, validator, BigInt(REST)]);
  await tron.stake(fan, 500_000n * TRX);
});

const fund = (trx: bigint) => pool.send(sponsor, "fund", [], trx * TRX);
const seatAll = async () => {
  for (const id of [1n, 2n, 3n]) await pool.send(sponsor, "seat", [id]);
};
const back = (index: number, trx: bigint) => tron.lend(fan, account[index]!, trx * TRX);
const lent = async (): Promise<bigint[]> => (await pool.view("table")).seats.map((seat: any) => seat.lent / TRX);
const steady = async (): Promise<bigint[]> => (await pool.view("table")).seats.map((seat: any) => seat.steady / TRX);
const split = () => pool.send(anyone, "split");
const near = (value: bigint, target: bigint, room = 2n) => {
  expect(value).toBeGreaterThanOrEqual(target - room);
  expect(value).toBeLessThanOrEqual(target + room);
};

test("only the sponsor decides, and only over the sponsor's own TRX", async () => {
  await expect(pool.send(anyone, "fund", [], TRX)).rejects.toThrow("OnlySponsor");
  await expect(pool.send(anyone, "seat", [1n])).rejects.toThrow("OnlySponsor");
  await expect(pool.send(anyone, "unseat", [1n])).rejects.toThrow("OnlySponsor");
  await expect(pool.send(anyone, "choose", [validator])).rejects.toThrow("OnlySponsor");
  await expect(pool.send(anyone, "leave", [TRX])).rejects.toThrow("OnlySponsor");
});

test("funding stakes all of it and votes with all of it", async () => {
  await fund(90_000n);
  expect(await pool.view("staked")).toBe(90_000n * TRX);
  expect(await tron.get("votes", pool.address)).toBe(90_000n);
  expect(await tron.balance(pool.address)).toBe(0n);
  await expect(pool.send(sponsor, "fund", [], TRX + 1n)).rejects.toThrow("WholeTrxOnly");
  await expect(pool.send(sponsor, "fund", [], 0n)).rejects.toThrow("WholeTrxOnly");
});

test("a vote for somebody who is not a candidate takes the whole deposit back", async () => {
  const wrong = await tron.deploy("Pool", anyone, [builders.address, sponsor, keeper, anyone, 0n]);
  const before = await tron.balance(sponsor);
  await expect(wrong.send(sponsor, "fund", [], 100n * TRX)).rejects.toThrow();
  expect(await tron.balance(sponsor)).toBe(before);
  expect(await wrong.view("staked")).toBe(0n);
});

test("with no backing anywhere the energy is shared equally", async () => {
  await fund(90_000n);
  await seatAll();
  await split();
  for (const trx of await lent()) near(trx, 30_000n);
});

test("four times the backing brings twice the energy", async () => {
  await fund(70_000n);
  await back(0, 40_000n);
  await back(1, 10_000n);
  await back(2, 2_500n);
  await seatAll();
  await split();
  const [wall, bell, well] = await lent();
  near(wall!, 40_000n);
  near(bell!, 20_000n);
  near(well!, 10_000n);
});

test("the pool's own loans do not count as backing", async () => {
  await fund(90_000n);
  await seatAll();
  await split();
  expect((await pool.view("table")).seats.map((seat: any) => seat.backing)).toEqual([0n, 0n, 0n]);
  expect(await builders.view("lentTo", [1n])).toBeGreaterThan(29_000n * TRX);
});

test("shares follow the public from one split to the next", async () => {
  await fund(60_000n);
  await seatAll();
  await back(0, 10_000n);
  await split();
  await tron.callBack(fan, account[0]!, 10_000n * TRX);
  await back(1, 10_000n);
  // The bell was not backed when this round began, so it has to hold its backing for one more round.
  tron.wait(REST);
  await split();
  for (const trx of await lent()) near(trx, 20_000n);
  tron.wait(REST);
  await split();
  const [wall, bell, well] = await lent();
  near(bell!, 60_000n);
  near(wall!, 0n);
  near(well!, 0n);
});

test("energy rented for one hour buys nothing", async () => {
  await fund(60_000n);
  await seatAll();
  await back(1, 10_000n);
  await back(0, 250_000n);
  await split();
  await tron.callBack(fan, account[0]!, 250_000n * TRX);
  tron.wait(REST);
  await split();
  expect((await lent())[0]).toBe(0n);
});

test("energy rented for the hour of every split is caught by one look in between", async () => {
  await fund(60_000n);
  await seatAll();
  await back(1, 10_000n);
  const rent = async () => {
    await back(0, 250_000n);
    await split();
    await tron.callBack(fan, account[0]!, 250_000n * TRX);
  };
  await rent();
  tron.wait(REST / 2);
  await pool.send(anyone, "look");
  expect(await steady()).toEqual([0n, 10_000n, 0n]);
  tron.wait(REST / 2);
  await rent();
  expect((await lent())[0]).toBe(0n);
});

test("a split has to wait for the rest", async () => {
  await fund(3_000n);
  await seatAll();
  await split();
  tron.wait(REST - 1);
  await expect(split()).rejects.toThrow("TooSoon");
  tron.wait(1);
  await split();
});

test("a split never lends more than there is, whatever the numbers", async () => {
  await fund(12_345n);
  await seatAll();
  let seed = 7n;
  const random = (most: bigint) => (seed = (seed * 48_271n) % 2_147_483_647n) % most;
  for (let round = 0; round < 25; round++) {
    for (let i = 0; i < 3; i++) {
      const now = await tron.get("lent", fan, account[i]!, 1n);
      if (now > 0n && random(2n) === 0n) await tron.callBack(fan, account[i]!, now);
      else await back(i, 1n + random(40_000n));
    }
    if (random(3n) === 0n) await fund(1n + random(5_000n));
    if (random(4n) === 0n) await tron.spend(account[Number(random(3n))]!, random(20_000n) * TRX);
    if (random(5n) === 0n) await pool.send(anyone, "look");
    tron.wait(REST);
    await split();
    const sum = (await pool.view("table")).seats.reduce((all: bigint, seat: any) => all + seat.lent, 0n);
    const staked = await pool.view("staked");
    expect(sum).toBeLessThanOrEqual(staked);
    expect(staked - sum).toBeLessThan(5n * TRX);
  }
});

test("energy that was spent today is lent again once it has recovered", async () => {
  await fund(60_000n);
  await back(0, 10_000n);
  await seatAll();
  await split();
  near((await lent())[0]!, 60_000n);

  // The wall's visitors spend it all, then the public moves to the bell.
  await tron.spend(account[0]!, 70_000n * TRX);
  await tron.callBack(fan, account[0]!, 10_000n * TRX);
  await back(1, 10_000n);
  await pool.send(anyone, "look");
  tron.wait(REST - DAY / 2);
  await tron.spend(account[0]!, 60_000n * TRX);
  tron.wait(DAY / 2);
  await split();
  const sum = (await lent()).reduce((a, b) => a + b, 0n);
  expect(sum).toBeLessThan(45_000n);
  expect(sum).toBeGreaterThan(20_000n);

  tron.wait(REST);
  await split();
  near((await lent())[1]!, 60_000n);
});

test("vote rewards go to the builders by share, five per cent to the keeper", async () => {
  await fund(70_000n);
  await back(0, 40_000n);
  await back(1, 10_000n);
  await back(2, 2_500n);
  await seatAll();
  await tron.reward(0.01);
  expect((await pool.view("table")).rewards).toBe(665n * TRX);
  await split();
  expect(await tron.balance(keeper)).toBe(35n * TRX);
  const paid = await Promise.all(account.map((who) => tron.balance(who)));
  near(paid[0]! / TRX, 380n, 1n);
  near(paid[1]! / TRX, 190n, 1n);
  near(paid[2]! / TRX, 95n, 1n);
  expect(await tron.balance(pool.address)).toBe(await pool.view("pot"));
  expect(await pool.view("pot")).toBeLessThan(3n);
});

test("rewards wait in the pot while nobody has a seat", async () => {
  await fund(10_000n);
  await tron.reward(0.01);
  await split();
  expect(await pool.view("pot")).toBe(95n * TRX);
  await expect(pool.send(anyone, "take")).rejects.toThrow("NothingYet");
  await pool.send(sponsor, "seat", [1n]);
  tron.wait(REST);
  await split();
  expect(await tron.balance(account[0]!)).toBe(95n * TRX);
  expect(await pool.view("pot")).toBe(0n);
});

test("the sponsor gets every TRX back", async () => {
  const before = await tron.balance(sponsor);
  await fund(90_000n);
  await seatAll();
  await split();
  await pool.send(sponsor, "leave", [90_000n * TRX]);
  expect(await lent()).toEqual([0n, 0n, 0n]);
  await expect(pool.send(anyone, "take")).rejects.toThrow("NothingYet");
  tron.wait(14 * DAY);
  await pool.send(anyone, "take");
  expect(await tron.balance(sponsor)).toBe(before);
  expect(await pool.view("staked")).toBe(0n);
});

test("leaving in part takes only what is needed out of the lamps", async () => {
  await fund(90_000n);
  await seatAll();
  await split();
  await pool.send(sponsor, "leave", [40_000n * TRX]);
  const left = await lent();
  near(left.reduce((a, b) => a + b, 0n), 50_000n, 3n);
  expect(await tron.get("votes", pool.address)).toBe(50_000n);
  await expect(pool.send(sponsor, "leave", [50_001n * TRX])).rejects.toThrow();
});

test("a second leave pays out the first, and the sponsor can still take it", async () => {
  await fund(100n);
  const before = await tron.balance(sponsor);
  await pool.send(sponsor, "leave", [40n * TRX]);
  tron.wait(14 * DAY);
  await pool.send(sponsor, "leave", [60n * TRX]);
  expect(await tron.balance(pool.address)).toBe(40n * TRX);
  await pool.send(anyone, "take");
  expect(await tron.balance(sponsor)).toBe(before + 40n * TRX);
  tron.wait(14 * DAY);
  await pool.send(anyone, "take");
  expect(await tron.balance(sponsor)).toBe(before + 100n * TRX);
});

test("the sponsor's exit never touches the builders' rewards", async () => {
  await fund(10_000n);
  await tron.reward(0.01);
  await split();
  const before = await tron.balance(sponsor);
  await pool.send(sponsor, "leave", [10_000n * TRX]);
  tron.wait(14 * DAY);
  await pool.send(sponsor, "take");
  expect(await tron.balance(sponsor)).toBe(before + 10_000n * TRX);
  expect(await tron.balance(pool.address)).toBe(95n * TRX);
  expect(await pool.view("pot")).toBe(95n * TRX);
});

test("a seat is taken once, given back whole, and there are twenty", async () => {
  await fund(90_000n);
  await seatAll();
  await expect(pool.send(sponsor, "seat", [1n])).rejects.toThrow("BadSeat");
  await expect(pool.send(sponsor, "seat", [9n])).rejects.toThrow("NoPage");
  await split();
  await pool.send(sponsor, "unseat", [1n]);
  expect(await builders.view("lentTo", [1n])).toBe(0n);
  await expect(pool.send(sponsor, "unseat", [1n])).rejects.toThrow("BadSeat");
  tron.wait(REST);
  await split();
  for (const trx of await lent()) near(trx, 45_000n);

  for (let i = 4n; i <= 21n; i++) {
    await builders.send(await tron.person(), "open", [`Builder ${i}`, "A line", "", NOWHERE]);
    await pool.send(sponsor, "seat", [i]);
  }
  await expect(pool.send(sponsor, "seat", [1n])).rejects.toThrow("BadSeat");
});

test("a builder who closed the page is left out and gets no seat", async () => {
  await fund(90_000n);
  await seatAll();
  await split();
  await builders.send(account[0]!, "close", [true]);
  tron.wait(REST);
  await split();
  const [wall, bell, well] = await lent();
  expect(wall).toBe(0n);
  near(bell!, 45_000n);
  near(well!, 45_000n);
  await pool.send(sponsor, "unseat", [1n]);
  await expect(pool.send(sponsor, "seat", [1n])).rejects.toThrow("BadSeat");
});

test("moving the vote keeps what was earned with the old one", async () => {
  await fund(10_000n);
  await pool.send(sponsor, "seat", [1n]);
  await tron.reward(0.01);
  await pool.send(sponsor, "choose", [await tron.candidate()]);
  await expect(pool.send(sponsor, "choose", [anyone])).rejects.toThrow();
  await split();
  expect(await tron.balance(account[0]!)).toBe(95n * TRX);
});

test("a full table still fits in one transaction", async () => {
  await fund(100_000n);
  for (let i = 4n; i <= 20n; i++) await builders.send(await tron.person(), "open", [`Builder ${i}`, "A line", "", NOWHERE]);
  for (let i = 1n; i <= 20n; i++) await pool.send(sponsor, "seat", [i]);
  await tron.reward(0.01);
  const { gas } = await split();
  expect(gas).toBeLessThan(2_000_000n);
});
