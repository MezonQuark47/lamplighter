import { readFileSync } from "node:fs";
import type { Hex } from "viem";
import { wall } from "../web/src/abi.ts";
import { ago, clock } from "../web/src/format.ts";
import nile from "../web/src/nile.json" with { type: "json" };
import { type Note, hide, mark, shown } from "../web/src/notes.ts";
import { Tron } from "../web/src/tron.ts";
import { signer } from "./lib.ts";

// Takes notes off The Wall on Nile. The chain keeps them, the site stops showing them to everybody.
//   npm run hide                        lists the notes, each with its mark in front
//   npm run hide -- ebcf9138 3184743d   takes these two off, up to 15 at a time

const contract = nile.wall as Hex;
const tron = new Tron("https://nile.trongrid.io");
tron.settle = 1_500;
const mason = signer(JSON.parse(readFileSync(new URL("../.keys/nile.json", import.meta.url), "utf8")).mason);

const notes = shown(await tron.events<Note>(contract, "Wrote", 50), mason.address);
const marks = process.argv.slice(2);
const unknown = marks.find((given) => !notes.some(({ id }) => mark(id) === given));
if (!marks.length || unknown) {
  if (unknown) console.log(`No note on the wall is marked ${unknown}. These are there:\n`);
  // Strangers wrote these, so they are printed in quotes, where they cannot give the terminal orders.
  for (const { id, at, args } of notes) console.log(`${mark(id)}  ${ago(at).padEnd(15)} ${JSON.stringify(args.text)}`);
  process.exit(unknown ? 1 : 0);
}

try {
  await tron.write(mason, wall, contract, "write", [hide(marks)]);
  console.log("Done. Whoever opens The Wall from now on does not see it.");
} catch (error) {
  const { message } = error as Error;
  if (!message.startsWith("Wait(")) throw error;
  console.log(`The wall takes one note every ten minutes, from its builder too. Try again at ${clock(Number(message.slice(5, -1)) * 1000 + 60_000)}.`);
  process.exit(1);
}
