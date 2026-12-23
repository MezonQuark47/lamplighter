import { pool as abi } from "../abi.ts";
import { count, plural, short, trx, until } from "../format.ts";
import { network, tron } from "../network.ts";
import { store } from "../store.ts";
import { TRX, toBase58 } from "../tron.ts";
import { connect, signer } from "../wallet.ts";
import { type Tell, action } from "./action.ts";
import { el, put } from "./dom.ts";

/** The contract goes by the time of the last block, which is a little behind the visitor's clock. */
const TWO_BLOCKS = 6_000;

/** The sponsor's table: who sits there, what the people lend them, and what the pool adds. */
export function poolTable(visit: (id: number) => void): HTMLElement {
  const rows = el("tbody", {});
  const sums = el("p", { className: "dim" });
  const clock = el("b", {});
  const tools = el("div", { className: "sponsor", hidden: true });

  const send = async (tell: Tell, name: "split" | "look" | "take" | "fund" | "seat" | "unseat" | "leave", args: readonly unknown[] = [], value = 0n) => {
    if (!signer) {
      tell("Asking your wallet…");
      await connect();
    }
    if (!signer) return;
    const { energy, bandwidth } = await tron.burn(abi, signer.address, network.pool, name, args, value);
    tell(energy + bandwidth > 0n ? `Sign in your wallet, about ${trx(energy + bandwidth)}…` : "Sign in your wallet…");
    await tron.write(signer, abi, network.pool, name, args, { value });
    await store.refresh();
  };

  const split = action("Split now", async (tell) => {
    await send(tell, "split");
    return "Shared out again. Thank you.";
  });
  const look = action("Take a reading", async (tell) => {
    await send(tell, "look");
    return "Written down.";
  }, "outline");
  split.button.addEventListener("click", () => put(look.said));
  look.button.addEventListener("click", () => put(split.said));

  const draw = () => {
    const { pool } = store;
    if (!pool) return;
    const whole = pool.seats.reduce((sum, { lent }) => sum + lent, 0n);
    const seats = [...pool.seats].sort((a, b) => Number(b.lent - a.lent));
    put(rows, seats.map(({ id, backing, steady, lent }) => {
      const share = whole > 0n ? (Number(lent) / Number(whole)) * 100 : 0;
      const name = store.house(id)?.name ?? `Builder ${id}`;
      return el(
        "tr",
        {},
        el("td", {}, el("button", { type: "button", className: "text", onclick: () => visit(id) }, name)),
        el("td", {}, trx(backing), steady < backing && el("small", {}, `counts as ${trx(steady)}`)),
        el("td", {}, el("i", { className: "bar", style: `--share: ${share}%` }), trx(lent)),
      );
    }));
    put(sums, `${trx(pool.staked)} from one sponsor, ${short(pool.sponsor)}. That is ${count(store.energy(pool.staked))} energy a day.`, pool.rewards >= TRX / 100n && ` The next split also hands ${trx(pool.rewards)} of vote rewards to the builders.`);
    tools.hidden = store.me !== pool.sponsor;
    if (!tools.hidden && !tools.childElementCount) put(tools, sponsorTools(send));
  };
  const tick = () => {
    if (!store.pool) return;
    const due = store.pool.next + TWO_BLOCKS <= Date.now();
    put(clock, due ? "The next split is due. Anybody may do it." : `Next split in ${until(store.pool.next)}`);
    split.button.hidden = !due;
  };
  store.addEventListener("change", () => {
    draw();
    tick();
  });
  setInterval(tick, 1000);

  return el(
    "div",
    { className: "pool" },
    el("table", {}, el("thead", {}, el("tr", {}, el("th", {}, "Builder"), el("th", {}, "Lent by people"), el("th", {}, "Added by the pool"))), rows),
    sums,
    el("p", { className: "row" }, clock, split.button, look.button),
    split.said,
    look.said,
    el("p", { className: "dim" }, "What counts is the lowest backing seen since the last split, so energy rented for just that hour brings nothing. Anybody can take a reading at any time."),
    tools,
  );
}

function sponsorTools(send: (tell: Tell, name: "take" | "fund" | "seat" | "unseat" | "leave", args?: readonly unknown[], value?: bigint) => Promise<void>) {
  const sum = (label: string) => el("input", { type: "text", inputMode: "numeric", placeholder: "TRX", ariaLabel: label });
  const read = (input: HTMLInputElement) => {
    const amount = BigInt(input.value.replace(/\D/g, "") || 0);
    if (!amount) throw new Error("Write how many TRX first.");
    return amount * TRX;
  };
  const [more, less] = [sum("TRX to add"), sum("TRX to take out")];
  const add = action("Add to the pool", async (tell) => {
    await send(tell, "fund", [], read(more));
    return "Added. It is lent out at the next split.";
  }, "outline");
  const leave = action("Take out", async (tell) => {
    const amount = read(less);
    if (amount > store.pool!.staked) throw new Error("There is less than that in the pool.");
    await send(tell, "leave", [amount]);
    return `On its way. TRON takes ${plural(store.unstakeDays, "day")} to unstake it.`;
  }, "outline");
  const take = action("Collect what is ready", async (tell) => {
    await send(tell, "take");
    return "It is in your wallet.";
  }, "outline");
  const seats = el("ul", { className: "ledger" });
  const draw = () => {
    const seated = new Set(store.pool?.seats.map(({ id }) => id));
    put(seats, store.houses.filter((house) => seated.has(house.id) || !house.closed).map((house) => {
      const move = action(seated.has(house.id) ? "Take the seat away" : "Give a seat", async (tell) => {
        await send(tell, seated.has(house.id) ? "unseat" : "seat", [BigInt(house.id)]);
      }, "text");
      return el("li", {}, el("span", {}, house.name, " ", el("small", {}, toBase58(house.account).slice(0, 8), "…")), move.button, move.said);
    }));
  };
  draw();
  store.addEventListener("change", draw);
  return el("div", { className: "form" }, el("h3", {}, "You are the sponsor"), el("div", { className: "row" }, more, add.button), add.said, el("div", { className: "row" }, less, leave.button), leave.said, take.button, take.said, seats);
}
