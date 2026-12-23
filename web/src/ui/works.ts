import type { Abi, Hex } from "viem";
import { bell, wall } from "../abi.ts";
import { ago, count, short, trx } from "../format.ts";
import { asGuest } from "../guests.ts";
import { network, tron } from "../network.ts";
import { type House, store } from "../store.ts";
import { ChainError, type Receipt, type Signer } from "../tron.ts";
import { signer } from "../wallet.ts";
import { action, ask } from "./action.ts";
import { el, put } from "./dom.ts";

// What the first two builders made can be used right on the street. Everybody else gets a link.

export const bellRang = new EventTarget();

export const proofLink = (id: string, text = "See it on TronScan") => network.explorer && el("a", { href: `${network.explorer}/transaction/${id}`, target: "_blank", rel: "noopener" }, text);

const bill = (house: House, { id, byBuilder, burned }: Receipt) =>
  el("span", {}, `You paid ${trx(BigInt(burned))}${burned ? " for bandwidth" : ""}. ${house.name}’s lamp paid ${count(byBuilder)} energy. `, proofLink(id));

/** With the visitor's own wallet if there is one, with a guest account otherwise. `most: 0` means the energy can never cost them. */
function call(abi: Abi, contract: Hex, name: string, args: readonly unknown[]): Promise<Receipt> {
  const run = async (who: Signer) => {
    const burn = await tron.burn(abi, who.address, contract, name, args);
    if (burn.energy > 0n) throw new ChainError("Not enough energy");
    ask(name, burn, "");
    return tron.write(who, abi, contract, name, args, { most: 0n });
  };
  return signer ? run(signer) : asGuest(tron, run);
}

/** `own`: whether the builder's account deployed the contract on the page. Anybody can write any address there. */
export function use(house: House, own: boolean): HTMLElement | null {
  if (own && house.work === network.wall) return writeOnTheWall(house);
  if (own && house.work === network.bell) return ringTheBell(house);
  const link = safeLink(house.link);
  return link ? el("section", {}, el("a", { className: "go", href: link.href, target: "_blank", rel: "noopener nofollow" }, `Open ${link.host}`)) : null;
}

export function safeLink(text: string): URL | null {
  try {
    const url = new URL(text);
    return url.protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

function writeOnTheWall(house: House) {
  const text = el("input", { type: "text", maxLength: 140, placeholder: "Your note, up to 140 characters", ariaLabel: "Your note" });
  const notes = el("ul", { className: "notes" });
  const list = async () => {
    const found = await tron.events<{ who: string; lamp: string; text: string }>(network.wall, "Wrote", 20);
    put(notes, found.map(({ at, args }) => el("li", { className: Number(args.lamp) > 0 ? "gold" : "" }, args.text, el("small", {}, `${short(args.who as `0x${string}`)}, ${ago(at)}`))));
  };
  const write = action("Write it", async (tell) => {
    const note = text.value.trim();
    if (!note) return "Write something first.";
    if (new TextEncoder().encode(note).length > 140) return "That is a little too long.";
    tell("Writing…");
    const receipt = await call(wall, network.wall, "write", [note]);
    text.value = "";
    setTimeout(list, 1500);
    void store.refresh();
    return bill(house, receipt);
  });
  text.addEventListener("keydown", (event) => event.key === "Enter" && write.button.click());
  list().catch(() => put(notes, el("li", {}, "The notes did not load. Open the house again to retry.")));
  return el("section", {}, el("h3", {}, "Leave a note"), el("div", { className: "row" }, text, write.button), write.said, guestLine("Your note is signed by"), notes);
}

function ringTheBell(house: House) {
  const last = el("p", { className: "dim" });
  const list = async () => {
    const [newest] = await tron.events<{ who: string; number: string }>(network.bell, "Rang", 1);
    if (newest) put(last, `Rung ${count(Number(newest.args.number))} times. The last one was ${short(newest.args.who as `0x${string}`)}, ${ago(newest.at)}.`);
  };
  const ring = action("Ring the bell", async (tell) => {
    tell("Pulling the rope…");
    const receipt = await call(bell, network.bell, "ring", []);
    bellRang.dispatchEvent(new Event("rang"));
    setTimeout(list, 1500);
    void store.refresh();
    return bill(house, receipt);
  });
  list().catch(() => {});
  return el("section", {}, el("h3", {}, "Pull the rope"), ring.button, ring.said, guestLine("It is rung for you by"), last);
}

function guestLine(start: string) {
  const line = el("p", { className: "dim", hidden: Boolean(signer) }, `No wallet needed. ${start} one of the street’s guest accounts, which own a millionth of a TRX each.`);
  store.addEventListener("change", () => (line.hidden = Boolean(signer)));
  return line;
}
