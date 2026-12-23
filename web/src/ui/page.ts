import { builders } from "../abi.ts";
import { count, short } from "../format.ts";
import { network, tron } from "../network.ts";
import { type House, store } from "../store.ts";
import { NOBODY, type Signer, TRX, fromBase58, toBase58 } from "../tron.ts";
import { connect, signer } from "../wallet.ts";
import { type Tell, action, ask } from "./action.ts";
import { el, put } from "./dom.ts";
import { safeLink } from "./works.ts";

const bytes = (text: string) => new TextEncoder().encode(text).length;
/** The contract counts bytes, so say why a text that looks short enough is not. */
const wide = (text: string) => (bytes(text) > text.length ? " Letters outside A to Z count as two or three." : "");
const field = (label: string, value: string, maxLength: number, placeholder = "") => {
  const input = el("input", { type: "text", value, maxLength, placeholder });
  return { input, row: el("label", { className: "field" }, el("span", {}, label), input) };
};

/** Every call to the street's own contract. The energy comes from the street's lamp. */
async function onTheStreet(who: Signer, tell: Tell, name: "open" | "edit" | "offer" | "say" | "close", args: readonly unknown[]) {
  ask(name, await tron.burn(builders, who.address, network.street, name, args), "The street’s own lamp");
  tell("Sign in your wallet…");
  await tron.write(who, builders, network.street, name, args);
}

/** Open a page, or edit the one there is. `typing` puts the name on the board of a house while it is being written. */
export function pageForm(house: House | null, typing: (name: string) => void = () => {}, opened: (id: number) => void = () => {}): HTMLElement {
  const name = field("Name", house?.name ?? "", 40, "What is written on your door");
  const line = field("One sentence", house?.line ?? "", 160, "What people can do with it");
  const link = field("Link", house?.link ?? "", 120, "https://");
  const work = field("Contract", house?.work ? toBase58(house.work) : "", 34, "T… or leave it empty for now");
  const verdict = el("div", { className: "verdict" });
  name.input.addEventListener("input", () => typing(name.input.value.trim()));
  work.input.addEventListener("input", () => void judge(work.input.value.trim(), verdict));
  if (house?.work) void judge(work.input.value, verdict);

  const go = action(house ? "Save" : "Open the page", async (tell) => {
    const [n, l, u, w] = [name, line, link, work].map(({ input }) => input.value.trim()) as [string, string, string, string];
    if (bytes(n) < 2 || bytes(n) > 40) throw new Error(`The name needs 2 to 40 letters.${wide(n)}`);
    if (!l || bytes(l) > 160) throw new Error(`Write one sentence, 160 letters at most.${wide(l)}`);
    if (u && !safeLink(u)) throw new Error("The link has to start with https://");
    const contract = w ? fromBase58(w) : NOBODY;
    if (!contract) throw new Error("That is not the address of a contract.");
    if (!signer) {
      tell("Asking your wallet…");
      await connect();
    }
    if (!signer) return;
    if (contract !== NOBODY) {
      const terms = await tron.terms(contract);
      if (!terms) throw new Error("There is no contract at this address on this network.");
      if (terms.deployer !== signer.address) throw new Error(`${short(terms.deployer)} deployed this contract, and TRON charges that account. Open the page from there.`);
    }
    const has = house?.id ?? Number(await tron.read(builders, network.street, "idOf", [signer.address]));
    if (!house && has) {
      opened(has);
      return "This account already has a page.";
    }
    await onTheStreet(signer, tell, house ? "edit" : "open", [n, l, u, contract]);
    await store.refresh();
    if (house) {
      store.dispatchEvent(new Event("edited"));
      return;
    }
    opened(Number(await tron.read(builders, network.street, "idOf", [signer.address])));
    return;
  });
  return el("div", { className: "form" }, name.row, line.row, link.row, work.row, verdict, go.button, go.said);
}

/** Whether the lamp would really pay for this contract, and the one click that makes it so. */
async function judge(text: string, verdict: HTMLElement) {
  const say = (...what: (Node | string | null)[]) => put(verdict, el("p", { className: "dim" }, ...what));
  if (!text) return put(verdict);
  const contract = fromBase58(text);
  if (!contract) return text.length >= 34 ? say("That is not a TRON address.") : put(verdict);
  say("Asking the node who pays for it…");
  const terms = await tron.terms(contract).catch(() => null);
  if (!terms) return say("There is no contract at this address on this network.");
  if (store.me && terms.deployer !== store.me) return say(`${short(terms.deployer)} deployed it. TRON charges that account, so open the page from there.`);
  if (terms.userPays === 0) return say(`Good. The account that deployed it pays all of the energy, up to ${count(terms.limit)} per call.`);
  const fix = action("Let the lamp pay all of it", async (tell) => {
    if (!signer) await connect();
    if (!signer) return;
    tell("Sign in your wallet…");
    await tron.act(signer, "/wallet/updatesetting", { contract_address: "41" + contract.slice(2), consume_user_resource_percent: 0 });
    await judge(text, verdict);
  }, "outline");
  put(verdict, el("p", { className: "dim" }, `People pay ${terms.userPays}% of its energy themselves right now.`), fix.button, fix.said);
}

function newsForm() {
  const text = el("textarea", { maxLength: 280, rows: 3, placeholder: "What did you do this week?", ariaLabel: "News" });
  const go = action("Tell them", async (tell) => {
    if (!signer || !text.value.trim()) return "Write something first.";
    if (bytes(text.value.trim()) > 280) return "That is a little too long.";
    await onTheStreet(signer, tell, "say", [text.value.trim()]);
    text.value = "";
    await store.refresh();
    return "Said. It shows on your page in a moment.";
  }, "outline");
  return el("div", { className: "form" }, text, go.button, go.said);
}

function perksForm(house: House) {
  const rows = [0, 1, 2].map((i) => {
    const perk = house.perks[i];
    return {
      least: el("input", { type: "text", inputMode: "numeric", value: perk ? String(perk.least / TRX) : "", placeholder: "TRX", ariaLabel: "From how many TRX" }),
      text: el("input", { type: "text", maxLength: 120, value: perk?.text ?? "", placeholder: "What they get", ariaLabel: "What they get" }),
    };
  });
  const go = action("Save", async (tell) => {
    if (!signer) return;
    const perks = rows.map(({ least, text }) => ({ least: BigInt(least.value.replace(/\D/g, "") || 0) * TRX, text: text.value.trim() })).filter(({ least, text }) => least > 0n && text);
    perks.sort((a, b) => Number(a.least - b.least));
    await onTheStreet(signer, tell, "offer", [perks.map(({ least }) => least), perks.map(({ text }) => text)]);
    await store.refresh();
    return "Saved.";
  }, "outline");
  return el("div", { className: "form" }, rows.map(({ least, text }) => el("div", { className: "row perk" }, least, text)), go.button, go.said);
}

/** What only the builder of a page sees on it. */
export function ownTools(house: House) {
  const fold = (title: string, inside: HTMLElement) => el("details", {}, el("summary", {}, title), inside);
  const shut = action(house.closed ? "Open the shop again" : "Close the shop", async (tell) => {
    if (!signer) return;
    await onTheStreet(signer, tell, "close", [!house.closed]);
    await store.refresh();
    store.dispatchEvent(new Event("edited"));
  }, "outline");
  return el(
    "section",
    { className: "own" },
    el("h3", {}, "This is your page"),
    fold("Say something to the people who light you", newsForm()),
    fold("What people get for their light", perksForm(house)),
    fold("Edit the page", pageForm(house)),
    fold(house.closed ? "Open again" : "Close", el("div", { className: "form" }, house.closed ? null : el("p", { className: "dim" }, "Your page stays where it is. The pool stops sending energy at its next split."), shut.button, shut.said)),
  );
}

