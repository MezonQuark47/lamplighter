import { expect, test } from "vitest";
import { hide, shown } from "../web/src/notes.ts";

const MASON = "0x00000000000000000000000000000000000000aa";
const VISITOR = "0x00000000000000000000000000000000000000bb";
const note = (id: string, who: string, text: string) => ({ at: 0, id: id.padEnd(64, "0"), args: { who, lamp: "0", text } });
const texts = (...notes: ReturnType<typeof note>[]) => shown(notes, MASON.toUpperCase().replace("0X", "0x")).map(({ args }) => args.text);

test("the wall's builder takes notes off, and the order to do it does not show either", () => {
  const [good, bad, worse] = [note("aaaa1111", VISITOR, "good"), note("bbbb2222", VISITOR, "bad"), note("cccc3333", VISITOR, "worse")];
  expect(texts(note("dddd4444", MASON, hide([bad.id, worse.id])), worse, good, bad)).toEqual(["good"]);
});

test("nobody else can, and the builder can still write about hiding", () => {
  const good = note("aaaa1111", VISITOR, "good");
  expect(texts(note("dddd4444", VISITOR, hide([good.id])), note("eeee5555", MASON, "hide and seek"), good)).toEqual(["hide aaaa1111", "hide and seek", "good"]);
});
