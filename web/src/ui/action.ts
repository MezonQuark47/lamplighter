import { trx } from "../format.ts";
import type { Burn } from "../tron.ts";
import { words } from "../wallet.ts";
import { el, put } from "./dom.ts";

export type Tell = (text: string) => void;
type Said = Node | string | void;

let agreed = "";

/** Nobody pays unasked: the first press only says what it would burn, the second one does it. */
export function ask(what: string, { energy, bandwidth }: Burn, lamp: string) {
  if (energy + bandwidth === 0n || agreed === what) {
    agreed = "";
    return;
  }
  agreed = what;
  const why = energy > 0n ? `${lamp} cannot pay for all of it right now` : "This is more bytes than your account can send for free today";
  throw new Error(`${why}, so it would burn about ${trx(energy + bandwidth)} of yours. Press again if you want that, or come back later.`);
}

/** A button that does something on the chain, and the line under it that says how it went. */
export function action(label: string, run: (tell: Tell) => Promise<Said>, look = "go") {
  let name = label;
  let busy = false;
  const said = el("p", { className: "said", role: "status" });
  const button = el("button", { className: look, type: "button" }, name);
  button.addEventListener("click", async () => {
    if (busy) return;
    busy = true;
    button.classList.add("busy");
    said.classList.remove("bad");
    put(said);
    try {
      put(said, (await run((text) => put(button, text))) ?? null);
    } catch (error) {
      said.classList.add("bad");
      put(said, words(error));
    }
    busy = false;
    button.classList.remove("busy");
    put(button, name);
  });
  const rename = (to: string) => {
    name = to;
    if (!busy) put(button, name);
  };
  return { button, said, rename };
}
