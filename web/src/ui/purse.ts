import { day, plural, short, trx } from "../format.ts";
import { network, tron } from "../network.ts";
import { store } from "../store.ts";
import { TRX, toBase58 } from "../tron.ts";
import { signer } from "../wallet.ts";
import { action } from "./action.ts";
import { el, put } from "./dom.ts";

/** What the connected wallet has, lends and can get back. */
export function purse(visit: (id: number) => void, signal: AbortSignal): HTMLElement {
  const about = el("ul", { className: "ledger" });
  const lamps = el("ul", { className: "ledger" });
  const waiting = el("ul", { className: "ledger" });
  const tip = el("p", { className: "dim" });
  const sign = async (run: () => Promise<unknown>) => {
    await run();
    await store.refresh();
  };

  const vote = action("Vote with all of it", async (tell) => {
    if (!signer || !store.pool || !store.account) return;
    tell("Sign in your wallet…");
    const { free, lent, bandwidth } = store.account;
    const who = store.pool.validator;
    await sign(() => tron.vote(signer!, [{ who, count: Number((free + lent + bandwidth) / TRX) }]));
    return "Your votes earn rewards from the next round on.";
  }, "outline");
  const unstake = action("Unstake what is at home", async (tell) => {
    if (!signer) return;
    tell("Sign in your wallet…");
    await sign(() => tron.unstake(signer!, store.lendable));
    return `TRON gives it back in ${plural(store.unstakeDays, "day")}.`;
  }, "outline");
  const collect = action("Collect it", async (tell) => {
    if (!signer) return;
    tell("Sign in your wallet…");
    await sign(() => tron.withdraw(signer!));
    return "It is in your balance.";
  }, "outline");

  const draw = () => {
    const { account, me } = store;
    if (!account || !me) return;
    if (!account.exists) {
      put(about, el("li", {}, "This account is not on TRON yet. It needs to receive its first TRX once."));
      return put(tip, network.faucet && el("a", { href: network.faucet, target: "_blank", rel: "noopener" }, "Get free test TRX"));
    }
    const line = (what: string, amount: bigint) => amount > 0n && el("li", {}, el("span", {}, what), trx(amount));
    put(about, el("li", {}, el("span", {}, "In the wallet"), trx(account.balance)), line("Staked for energy, at home", account.free), line("Staked for energy, lent out", account.lent), line("Staked for bandwidth", account.bandwidth));
    put(lamps, store.houses.filter(({ yours }) => yours > 0n).map((house) => el("li", {}, el("button", { type: "button", className: "text", onclick: () => visit(house.id) }, house.name), trx(house.yours))));
    lamps.parentElement!.hidden = !lamps.childElementCount;
    put(waiting, account.unstaking.map(({ amount, at }) => el("li", {}, el("span", {}, at <= Date.now() ? "Ready" : `Ready on ${day(at)}`), trx(amount))));
    waiting.parentElement!.hidden = !waiting.childElementCount;
    collect.button.hidden = !account.unstaking.some(({ at }) => at <= Date.now());
    unstake.button.hidden = store.lendable < TRX;
    const power = Number((account.free + account.lent + account.bandwidth) / TRX);
    const used = account.votes.reduce((sum, { count }) => sum + count, 0);
    vote.button.hidden = power === 0 || used > 0;
    put(tip, power > 0 && used === 0 ? "You have votes and use none of them. Votes are what earns you rewards, lent out or not." : account.bandwidth > 0n ? `Stake for bandwidth cannot light a lamp. To use it here, unstake it first and stake it again for energy. That takes ${plural(store.unstakeDays, "day")}.` : null);
  };
  store.addEventListener("change", draw, { signal });

  const body = el(
    "div",
    {},
    el("h3", {}, store.me ? el("abbr", { title: toBase58(store.me) }, short(store.me)) : ""),
    about,
    el("section", {}, el("h3", {}, "Houses you light"), lamps),
    el("section", {}, el("h3", {}, "On its way back to you"), waiting, collect.button, collect.said),
    tip,
    vote.button,
    vote.said,
    unstake.button,
    unstake.said,
  );
  draw();
  return body;
}
