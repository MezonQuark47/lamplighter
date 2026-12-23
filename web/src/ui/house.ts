import { ago, clock, count, day, plural, short, trx } from "../format.ts";
import { network, tron } from "../network.ts";
import { type House, store } from "../store.ts";
import { TRX } from "../tron.ts";
import { connect, signer } from "../wallet.ts";
import { action } from "./action.ts";
import { el, put } from "./dom.ts";
import { ownTools } from "./page.ts";
import { safeLink, use } from "./works.ts";

const SHOWN = 20_000; // the end of the slider before we know a wallet
const FEES = 5n * TRX; // stays behind, so that somebody can still pay for bandwidth

/** How many people a day a lamp pays for, in words, or when it will do so again. */
export function free(house: House): string {
  if (store.spent(house)) return `Used up until about ${clock(store.lamps.get(house.id)!.back)}`;
  const uses = store.uses(house);
  if (uses >= 1.5) return `${count(Math.round(uses))} free uses a day`;
  if (uses >= 0.75) return "One free use a day";
  return uses > 0 ? `One free use every ${count(Math.round(1 / uses))} days` : "No free uses yet";
}

/** Slider places are spread evenly over 1, 10, 100 …, and land on round numbers. */
function amountAt(place: number, most: number) {
  const raw = most ** place;
  const step = 10 ** Math.max(0, Math.floor(Math.log10(raw)) - 1);
  return Math.max(1, Math.min(most, Math.round(raw / step) * step));
}
const placeOf = (amount: number, most: number) => (most <= 1 ? 1 : Math.log(Math.max(1, amount)) / Math.log(most));

/** Everything about one house. `preview` shows on the street what lending so much more would do. */
export function housePanel(id: number, preview: (more: bigint) => void, signal: AbortSignal): HTMLElement {
  const house = () => store.house(id)!;
  const start = house();

  const uses = el("b", {});
  const sums = el("p", { className: "dim" });
  const slider = el("input", { type: "range", min: "0", max: "1000", ariaLabel: "How much energy to lend, in TRX" });
  const field = el("input", { type: "text", inputMode: "numeric", ariaLabel: "TRX to lend from" });
  const promise = el("p", {});
  const terms = el("p", { className: "dim" });
  const yours = el("div", { className: "yours" });
  const perks = el("ul", { className: "perks" });
  const lenders = el("ul", { className: "ledger" });
  let amount = 1_000;
  let touched = false;

  const most = () => (store.account ? Math.max(1, Math.floor(Number(store.lendable + spare()) / Number(TRX))) : SHOWN);
  const spare = () => {
    const left = (store.account?.balance ?? 0n) - FEES;
    return left > 0n ? left : 0n;
  };

  const light = action(`Light ${start.name}`, async (tell) => {
    if (!signer) {
      tell("Asking your wallet…");
      await connect();
      return "Connected. Check the amount, then press once more.";
    }
    const sum = BigInt(amount) * TRX;
    const missing = sum - store.lendable;
    if (missing > spare()) return el("span", {}, "There is not enough TRX in your wallet for this. ", network.faucet && el("a", { href: network.faucet, target: "_blank", rel: "noopener" }, "Get free test TRX"));
    if (missing > 0n) {
      tell("Sign 1 of 2: stake…");
      await tron.stake(signer, missing);
      tell("Sign 2 of 2: lend…");
    } else {
      tell("Sign in your wallet…");
    }
    const { id: receipt } = await tron.lend(signer, start.account, sum);
    touched = false;
    amount = 1_000;
    preview(0n);
    put(back.said);
    await Promise.all([store.refresh(), store.light(id), weigh()]);
    return el("span", {}, `Lit. Your ${trx(sum)} stay in your wallet, their energy is here now. `, network.explorer && el("a", { href: `${network.explorer}/transaction/${receipt}`, target: "_blank", rel: "noopener" }, "See it on TronScan"));
  });

  const back = action("Take it back", async (tell) => {
    if (!signer) return;
    tell("Sign in your wallet…");
    await tron.callBack(signer, start.account, house().yours);
    put(light.said);
    await Promise.all([store.refresh(), store.light(id), weigh()]);
    return "The energy is yours again.";
  }, "outline");

  async function weigh() {
    await store.weigh(house());
    draw();
  }

  function choose(next: number) {
    amount = Math.max(1, Math.min(most(), Math.round(next) || 1));
    touched = true;
    preview(BigInt(amount) * TRX);
    draw();
  }
  slider.addEventListener("input", () => {
    choose(amountAt(Number(slider.value) / 1000, most()));
    field.value = count(amount);
  });
  field.addEventListener("input", () => choose(Number(field.value.replace(/\D/g, ""))));
  field.addEventListener("blur", () => (field.value = count(amount)));
  field.addEventListener("keydown", (event) => event.key === "Enter" && light.button.click());

  function draw() {
    const now = house();
    const limit = most();
    if (amount > limit) amount = limit;
    if (document.activeElement !== field) field.value = count(amount);
    slider.value = String(placeOf(amount, limit) * 1000);
    slider.style.setProperty("--at", `${placeOf(amount, limit) * 100}%`);

    put(uses, free(now));
    const by = store.lenders.get(id)?.length;
    const lamp = store.lamps.get(id);
    const spent = store.spent(now);
    const left = lamp?.energy ? ` ${Math.round((lamp.left / lamp.energy) * 100)}% of today’s is left${spent ? ", too little for the next visitor" : ""}.` : "";
    if (now.lent > 0n) put(sums, `${trx(now.lent)} of stake${by ? ` from ${plural(by, "account")}` : ""} ${by === 1 ? "makes" : "make"} ${count(store.energy(now.lent))} energy here every day.`, left);
    else put(sums, "Nobody lights this house yet.", left && ` The builder’s own stake keeps it going with ${count(lamp!.energy)} energy a day.${left}`);
    const sum = BigInt(amount) * TRX;
    const more = store.uses(now, sum);
    put(promise, more >= 1 ? `Pays for ${plural(Math.round(more), "more person", "more people")} every day.` : `Pays for one more person every ${count(Math.max(2, Math.round(1 / more)))} days.`, spent && !store.spent(now, sum) && " The lamp is back at once.");

    const needs = signer ? sum - store.lendable : 0n;
    const resting = store.account ? store.account.free - store.lendable : 0n;
    put(terms, needs > 0n ? `Two signatures: one stakes ${trx(needs)} in your own wallet, one lends the energy. To turn stake back into TRX, TRON takes ${plural(store.unstakeDays, "day")}.` : "Your TRX stays in your wallet. Only the energy goes, and you can take it back any time.", resting >= TRX && ` ${trx(resting)} of your stake cannot be lent right now. Its energy was used today, and that takes up to a day to come back.`);

    yours.hidden = now.yours === 0n;
    if (now.yours > 0n) put(yours, el("p", {}, "You light this house with ", el("b", {}, trx(now.yours)), "."), back.button, back.said);

    put(perks, now.perks.map((perk) => el("li", { className: now.yours >= perk.least ? "gold" : "" }, el("span", {}, `From ${trx(perk.least)}`), perk.text)));
    perks.parentElement!.hidden = now.perks.length === 0;

    const known = store.lenders.get(id) ?? [];
    put(lenders, known.slice(0, 8).map(({ who, lent }) => el("li", {}, el("span", {}, who === network.pool ? "The pool" : who === store.me ? "You" : short(who)), trx(lent))), known.length > 8 && el("li", {}, `and ${plural(known.length - 8, "other")}`));
    lenders.parentElement!.hidden = known.length === 0;
  }

  const link = safeLink(start.link);
  const mine = store.me === start.account;
  const works = el("div", {});
  const verdict = el("p", { className: "dim" }, "Asking the node who pays…");
  void check(start, verdict).then((own) => put(works, use(start, own)));
  const panel = el(
    "div",
    { className: "house" },
    el("h2", { className: "sign" }, start.name),
    el("p", { className: "line" }, start.line),
    el("p", { className: "dim" }, `Here since ${day(start.since)}. Last heard from ${ago(start.spoke)}.`, link && !mine ? [" ", el("a", { href: link.href, target: "_blank", rel: "noopener nofollow" }, link.host)] : null, start.closed ? " This builder has closed the shop." : null),
    el("section", { className: "lamp" }, uses, sums, yours, mine ? el("p", { className: "dim" }, "TRON does not let you lend to yourself. But if you stake TRX for energy in this account, that pays for your visitors too.") : [el("div", { className: "row" }, slider, el("label", { className: "sum" }, field, "TRX")), promise, light.button, light.said, terms]),
    works,
    el("section", {}, el("h3", {}, "For the people who light it"), perks),
    el("section", {}, el("h3", {}, "Lit by"), lenders),
    newsOf(id, signal),
    el("section", {}, el("h3", {}, "Who pays"), verdict),
    mine && ownTools(start),
  );
  field.value = count(amount);
  draw();

  store.addEventListener("change", () => store.house(id) && draw(), { signal });
  void store.light(id).catch(() => {});
  void weigh();
  const again = setInterval(weigh, 15_000);
  signal.addEventListener("abort", () => clearInterval(again));
  signal.addEventListener("abort", () => touched && preview(0n));
  return panel;
}

function newsOf(id: number, signal: AbortSignal) {
  const list = el("ul", { className: "news" });
  const section = el("section", { hidden: true }, el("h3", {}, "News"), list);
  const load = async () => {
    const news = await store.news(id);
    section.hidden = news.length === 0;
    put(list, news.slice(0, 5).map(({ at, args }) => el("li", {}, args.text, el("small", {}, day(at)))));
  };
  let spoke = store.house(id)!.spoke;
  store.addEventListener("change", () => {
    const now = store.house(id)!.spoke;
    if (now !== spoke) setTimeout(() => load().catch(() => {}), 1500); // the event log is a moment behind the chain
    spoke = now;
  }, { signal });
  load().catch(() => {});
  return section;
}

/** The one thing no contract can check: that the lamp really pays for what this builder made. */
async function check(house: House, line: HTMLElement): Promise<boolean> {
  if (!house.work) {
    put(line, "This builder has not named a contract yet, so nobody can check who pays for it.");
    return false;
  }
  const terms = await tron.terms(house.work).catch(() => undefined);
  const own = terms?.deployer === house.account;
  line.classList.toggle("bad", Boolean(terms) && (!own || terms!.userPays > 0));
  if (terms === undefined) put(line, "The node did not answer who pays for this contract.");
  else if (terms === null) put(line, "The contract on this page does not exist.");
  else if (!own) put(line, "Careful: another account deployed the contract on this page, so this lamp does not pay for it.");
  else if (terms.userPays > 0) put(line, `Careful: people still pay ${terms.userPays}% of the energy themselves.`);
  else put(line, "Checked with the TRON node just now: people pay 0% of the energy, the builder’s account pays all of it.");
  return own;
}
