import { beforeEach, expect, test } from "vitest";
import type { Hex } from "viem";
import { type Contract, Tron, TRX, same } from "./tron.ts";

const NOWHERE = "0x0000000000000000000000000000000000000000";

let tron: Tron;
let builders: Contract;
let wall: Contract;
let mason: Hex;
let visitor: Hex;

beforeEach(async () => {
  tron = await Tron.start();
  [mason, visitor] = [await tron.person(), await tron.person(0n)];
  builders = await tron.deploy("Builders", mason);
  wall = await tron.deploy("Wall", mason, [builders.address]);
});

test("somebody with no TRX at all can write", async () => {
  const { events } = await wall.send(visitor, "write", ["First!"]);
  expect(events).toHaveLength(1);
  expect(events[0]!.args).toMatchObject({ lamp: 0n, text: "First!" });
  expect(same(events[0]!.args.who, visitor)).toBe(true);
});

test("nobody writes twice in a row, and notes have a length", async () => {
  await wall.send(visitor, "write", ["one"]);
  await expect(wall.send(visitor, "write", ["two"])).rejects.toThrow("Wait");
  await wall.send(mason, "write", ["somebody else may"]);
  tron.wait(600);
  await wall.send(visitor, "write", ["two"]);
  await expect(wall.send(mason, "write", [""])).rejects.toThrow("BadText");
  await expect(wall.send(mason, "write", ["x".repeat(141)])).rejects.toThrow("BadText");
});

test("a note carries the tier its writer had at that moment", async () => {
  await builders.send(mason, "open", ["The Wall", "Write for free", "", NOWHERE]);
  await builders.send(mason, "offer", [[100n * TRX], ["Your notes glow"]]);
  const fan = await tron.person();
  await tron.stake(fan, 500n * TRX);
  await tron.lend(fan, mason, 150n * TRX);
  expect((await wall.send(fan, "write", ["with a lamp"])).events[0]!.args.lamp).toBe(1n);
  await tron.callBack(fan, mason, 150n * TRX);
  tron.wait(600);
  expect((await wall.send(fan, "write", ["without"])).events[0]!.args.lamp).toBe(0n);
});

test("the bell counts, and lets everybody have a turn", async () => {
  const bell = await tron.deploy("Bell", mason);
  await bell.send(visitor, "ring");
  await expect(bell.send(visitor, "ring")).rejects.toThrow("Wait");
  await bell.send(mason, "ring");
  tron.wait(60);
  const { events } = await bell.send(visitor, "ring");
  expect(events[0]!.args.number).toBe(3n);
  expect(await bell.view("rings")).toBe(3n);
});
