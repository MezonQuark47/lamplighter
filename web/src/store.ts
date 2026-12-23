import type { Hex } from "viem";
import { builders, pool as poolAbi, wall } from "./abi.ts";
import { network, tron } from "./network.ts";
import { type Note, shown } from "./notes.ts";
import { type Account, NOBODY, TRX } from "./tron.ts";

/** The most a first visit takes: the longest note and one ring, measured on Nile, and a usual call for the rest. */
export const COST = { wall: 27_400, bell: 27_100, other: 30_000 };

export interface House {
  id: number;
  account: Hex;
  work: Hex | null;
  since: number;
  spoke: number;
  closed: boolean;
  name: string;
  line: string;
  link: string;
  lent: bigint;
  yours: bigint;
  perks: { least: bigint; text: string }[];
}

/** Energy goes down as people use what a builder made, and fills up again over the day. */
export interface Lamp {
  energy: number;
  left: number;
  /** When there is enough for the next visitor, if there is not enough now. */
  back: number;
}

export interface Seat {
  id: number;
  backing: bigint;
  steady: bigint;
  lent: bigint;
}

export interface Pool {
  sponsor: Hex;
  validator: Hex;
  staked: bigint;
  rewards: bigint;
  next: number;
  rest: number;
  seats: Seat[];
}

class Store extends EventTarget {
  houses: House[] = [];
  pool: Pool | null = null;
  /** Energy one staked TRX makes in a day. */
  perTrx = 0;
  unstakeDays = 14;
  me: Hex | null = null;
  account: Account | null = null;
  lendable = 0n;
  readonly lenders = new Map<number, { who: Hex; lent: bigint }[]>();
  readonly lamps = new Map<number, Lamp>();
  ready = false;

  private asked = 0;
  private mason: Hex | null = null;

  async refresh() {
    const turn = ++this.asked;
    const { me } = this;
    const [pages, table, resources, account, lendable] = await Promise.all([
      tron.read(builders, network.street, "pages", [1n, 70n, me ?? NOBODY]),
      tron.read(poolAbi, network.pool, "table", []),
      // The network's totals come with every account that exists, and the pool always does.
      tron.resources(network.pool),
      me ? tron.account(me) : null,
      me ? tron.lendable(me) : 0n,
    ]);
    const houses = pages.map(({ id, lent, yours, builder, perks }) => ({
      ...builder,
      id: Number(id),
      lent,
      yours,
      work: builder.work === NOBODY ? null : (builder.work.toLowerCase() as Hex),
      account: builder.account.toLowerCase() as Hex,
      since: builder.since * 1000,
      spoke: builder.spoke * 1000,
      perks: perks.map((perk) => ({ ...perk })),
    }));
    // One question per lamp, so not for the whole length of a long street.
    await Promise.all(houses.filter(({ lent }) => lent > 0n).slice(0, 21).map((house) => this.weigh(house)));
    // A slower answer to an older question must not undo a newer one.
    if (turn !== this.asked) return;
    this.houses = houses;
    this.pool = {
      sponsor: table.sponsor.toLowerCase() as Hex,
      validator: table.validator.toLowerCase() as Hex,
      staked: table.staked,
      rewards: table.rewards,
      next: Number(table.next) * 1000,
      rest: Number(table.rest),
      seats: table.seats.map((seat) => ({ ...seat, id: Number(seat.id) })),
    };
    this.perTrx = resources.perTrx;
    this.account = account;
    this.lendable = lendable;
    this.ready = true;
    this.dispatchEvent(new Event("change"));
  }

  async network() {
    const { chainParameter } = await tron.post("/wallet/getchainparameters", {});
    const value = (key: string, usual: number) => chainParameter.find((entry: any) => entry.key === key)?.value ?? usual;
    this.unstakeDays = value("getUnfreezeDelayDays", 14);
    tron.energyPrice = BigInt(value("getEnergyFee", 100));
    tron.bytePrice = BigInt(value("getTransactionFee", 1000));
  }

  /** Who lights a house, the largest first. The pool is one of them. */
  async light(id: number) {
    const house = this.house(id);
    if (!house) return [];
    const who = (await tron.lenders(house.account)).slice(0, 100);
    const lent = who.length ? await tron.read(builders, network.street, "shares", [BigInt(id), who]) : [];
    const lenders = who.map((address, i) => ({ who: address, lent: lent[i]! })).filter((entry) => entry.lent > 0n);
    lenders.sort((a, b) => Number(b.lent - a.lent));
    this.lenders.set(id, lenders);
    this.dispatchEvent(new Event("change"));
    return lenders;
  }

  /** How much of today's energy a lamp has left. If the node does not say, we go on with what we knew. */
  async weigh(house: House) {
    try {
      const { energy, energyUsed } = await tron.resources(house.account);
      const left = Math.max(0, energy - energyUsed);
      const missing = this.cost(house) - left;
      const wait = missing > 0 && energyUsed > 0 ? (missing / energyUsed) * (await tron.recovery(house.account)) : 0;
      this.lamps.set(house.id, { energy, left, back: Date.now() + wait });
    } catch {}
  }

  /** What a builder has told the people who light it, the newest first. */
  async news(id: number) {
    const all = await tron.events<{ id: string; text: string }>(network.street, "News", 100);
    return all.filter(({ args }) => Number(args.id) === id);
  }

  /** What is written on The Wall, the newest first. */
  async notes(most: number) {
    this.mason ??= await tron.read(wall, network.wall, "builder", []);
    return shown(await tron.events<Note>(network.wall, "Wrote", 50), this.mason).slice(0, most);
  }

  house = (id: number) => this.houses.find((house) => house.id === id);

  cost(house: House | undefined) {
    return house?.work === network.wall ? COST.wall : house?.work === network.bell ? COST.bell : COST.other;
  }

  /** Whether a lamp has burned down too far for the next visitor. `more` is what somebody is thinking of lending. */
  spent(house: House, more = 0n) {
    const lamp = this.lamps.get(house.id);
    const cost = this.cost(house);
    // A lamp that never has enough for a whole visit is small, not used up.
    return Boolean(lamp && lamp.energy >= cost && lamp.left + this.energy(more) < cost);
  }

  energy = (sun: bigint) => (Number(sun) / Number(TRX)) * this.perTrx;

  /** How many people can use what this builder made today, without paying. */
  uses = (house: House, sun = house.lent) => this.energy(sun) / this.cost(house);

  /** The brightness of a lamp, 0 to 1. The first free use a day makes the most difference, a thousand is as bright as it gets. */
  level(house: House, sun = house.lent) {
    const uses = this.uses(house, sun);
    return Math.min(1, 0.45 * (uses / (uses + 0.25)) + 0.55 * (Math.log10(1 + uses) / 3));
  }
}

export const store = new Store();
