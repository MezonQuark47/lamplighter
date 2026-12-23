import type { Happening } from "./tron.ts";

export interface Note {
  who: string;
  lamp: string;
  text: string;
}

// Anybody can write on The Wall, and the chain forgets nothing. What the site shows is up to the wall's builder: they
// take notes off with a note of their own, which says "hide" and how the transactions of the others begin. It is always
// newer than what it hides, so whoever reads the newest notes has read it too.

export const mark = (id: string) => id.slice(0, 8);
export const hide = (ids: string[]) => ["hide", ...ids.map(mark)].join(" ");

/** The notes without the ones the builder took off. */
export function shown(notes: Happening<Note>[], builder: string): Happening<Note>[] {
  const orders = notes.filter(({ args }) => args.who.toLowerCase() === builder.toLowerCase() && /^hide( [0-9a-f]{8})+$/.test(args.text));
  const gone = new Set(orders.flatMap(({ args }) => args.text.split(" ").slice(1)));
  return notes.filter((note) => !orders.includes(note) && !gone.has(mark(note.id)));
}
