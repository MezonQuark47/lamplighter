import { readFileSync } from "node:fs";
import { Common, Hardfork, Mainnet } from "@ethereumjs/common";
import { createEVM, type EVM, type PrecompileInput } from "@ethereumjs/evm";
import { SimpleStateManager } from "@ethereumjs/statemanager";
import { Account, Address, bigIntToBytes, bytesToBigInt, bytesToHex, createAddressFromString, hexToBytes, setLengthLeft } from "@ethereumjs/util";
import {
  type Abi,
  type Hex,
  decodeErrorResult,
  decodeEventLog,
  decodeFunctionResult,
  encodeDeployData,
  encodeFunctionData,
  getAddress,
  keccak256,
  toBytes,
} from "viem";

// A TRON small enough to test on: a plain EVM that runs the compiled contracts as they are, plus TRON's staking
// instructions (0xd8 to 0xdf) and lookups (0x1000005 to 0x1000015). The rules follow java-tron's own processors in
// actuator/src/main/java/org/tron/core/vm/nativecontract, including the ones that surprise people:
//  - unstaking also pays out everything that has finished waiting, without saying so to the contract;
//  - energy that was spent comes back spent when it is called back, and cannot be lent again until it recovers;
//  - votes shrink with the stake.

export const TRX = 1_000_000n;
export const DAY = 86_400;
const BANDWIDTH = 0n;
const ENERGY = 1n;
const MOST_UNSTAKES = 32n;
const PER_VOTE = 1_000_000_000n;
const LEDGER = createAddressFromString("0x000000000000000000000000000000000001ed6e");

const min = (a: bigint, b: bigint) => (a < b ? a : b);
const max = (a: bigint, b: bigint) => (a > b ? a : b);
const word = (n: bigint) => setLengthLeft(bigIntToBytes(n), 32);
const wordToHex = (n: bigint) => bytesToHex(setLengthLeft(bigIntToBytes(n & ((1n << 160n) - 1n)), 20)) as Hex;

export interface Sent {
  result: any;
  events: { name: string; args: any }[];
  gas: bigint;
}

export interface Contract {
  address: Hex;
  send(from: Hex, name: string, args?: unknown[], value?: bigint, signer?: Hex): Promise<Sent>;
  view(name: string, args?: unknown[]): Promise<any>;
}

export class Tron {
  now = 1_800_000_000;
  unstakeDays = 14n;
  private evm!: EVM;
  private people = 0;
  private known: Abi = [];
  private asking: Hex = "0x";
  private readonly state = new SimpleStateManager();

  static async start(): Promise<Tron> {
    const tron = new Tron();
    await tron.state.putAccount(LEDGER, new Account(1n, 0n));
    const system = (index: bigint) => createAddressFromString(wordToHex(0x1000000n + index));
    const lookup = (index: bigint, answer: (args: bigint[]) => Promise<bigint> | bigint) => ({
      address: system(index),
      function: async (input: PrecompileInput) => {
        const args: bigint[] = [];
        for (let at = 0; at < input.data.length; at += 32) args.push(bytesToBigInt(input.data.subarray(at, at + 32)));
        return { executionGasUsed: 50n, returnValue: word(await answer(args)) };
      },
    });
    const instruction = (opcode: number, opcodeName: string, baseFee: number, run: (owner: Hex, pop: () => bigint, machine: any) => Promise<bigint>) => ({
      opcode,
      opcodeName,
      baseFee,
      logicFunction: async (machine: any) => {
        if (opcode >= 0xd8 && machine.interpreter.isStatic()) throw new Error(`${opcodeName} in a view`);
        const owner = machine.interpreter.getAddress().toString() as Hex;
        machine.stack.push(await run(owner, () => machine.stack.pop(), machine));
        // The machine keeps its own copy of the running account and would not notice TRX these instructions pay out.
        machine.env.contract = await tron.state.getAccount(machine.interpreter.getAddress());
      },
    });
    const yes = async (done: Promise<boolean>) => ((await done) ? 1n : 0n);

    tron.evm = await createEVM({
      common: new Common({ chain: Mainnet, hardfork: Hardfork.Shanghai }),
      stateManager: tron.state,
      customOpcodes: [
        // Every function that is not payable starts by checking that no TRC-10 token came along.
        instruction(0xd2, "CALLTOKENVALUE", 2, async () => 0n),
        instruction(0xd3, "CALLTOKENID", 2, async () => 0n),
        instruction(0xd8, "VOTEWITNESS", 30000, async (owner, pop, machine) => {
          const [amounts, amountsAt, names, namesAt] = [pop(), pop(), pop(), pop()];
          const list = (at: bigint, n: bigint) =>
            Array.from({ length: Number(n) }, (_, i) => bytesToBigInt(machine.memory.read(Number(at) + 32 * (i + 1), 32)));
          return yes(tron.vote(owner, list(namesAt, names).map(wordToHex), list(amountsAt, amounts)));
        }),
        instruction(0xd9, "WITHDRAWREWARD", 20000, (owner) => tron.withdrawReward(owner)),
        instruction(0xda, "FREEZEBALANCEV2", 10000, (owner, pop) => {
          const [kind, amount] = [pop(), pop()];
          return yes(tron.stake(owner, amount, kind));
        }),
        instruction(0xdb, "UNFREEZEBALANCEV2", 10000, (owner, pop) => {
          const [kind, amount] = [pop(), pop()];
          return yes(tron.unstake(owner, amount, kind));
        }),
        instruction(0xdd, "WITHDRAWEXPIREUNFREEZE", 10000, (owner) => tron.withdrawUnstaked(owner)),
        instruction(0xde, "DELEGATERESOURCE", 10000, (owner, pop) => {
          const [kind, amount, to] = [pop(), pop(), pop()];
          return yes(tron.lend(owner, wordToHex(to), amount, kind));
        }),
        instruction(0xdf, "UNDELEGATERESOURCE", 10000, (owner, pop) => {
          const [kind, amount, to] = [pop(), pop(), pop()];
          return yes(tron.callBack(owner, wordToHex(to), amount, kind));
        }),
      ],
      customPrecompiles: [
        // This one takes no argument, it answers for whoever asks.
        lookup(0x05n, async () => (await tron.get("reward", tron.asking)) + (await tron.owed(tron.asking))),
        lookup(0x0bn, ([code]) => (code === 5n ? tron.unstakeDays : 0n)),
        lookup(0x0dn, ([who, kind]) => tron.get("free", wordToHex(who!), kind!)),
        lookup(0x0fn, ([who]) => tron.lendable(wordToHex(who!))),
        lookup(0x10n, ([to, from, kind]) =>
          to === from ? tron.get("free", wordToHex(to!), kind!) : tron.get("lent", wordToHex(from!), wordToHex(to!), kind!),
        ),
        lookup(0x14n, ([who, kind]) => tron.get("out", wordToHex(who!), kind!)),
        lookup(0x15n, ([who, kind]) => tron.get("in", wordToHex(who!), kind!)),
      ],
    });
    tron.evm.events!.on("beforeMessage", (message, resolve) => {
      tron.asking = message.caller.toString() as Hex;
      resolve?.();
    });
    return tron;
  }

  // ---- people and time ----

  async person(trx = 1_000_000n): Promise<Hex> {
    const who = wordToHex(BigInt(keccak256(toBytes(`person ${++this.people}`))));
    await this.state.putAccount(createAddressFromString(who), new Account(0n, trx * TRX));
    return who;
  }

  wait(seconds: number) {
    this.now += seconds;
  }

  async balance(who: Hex): Promise<bigint> {
    return (await this.state.getAccount(createAddressFromString(who)))?.balance ?? 0n;
  }

  /** Vote rewards for everybody who votes, in TRX per vote. */
  async reward(trxPerVote: number) {
    await this.add(BigInt(Math.round(trxPerVote * 1e6)) * PER_VOTE, "index");
  }

  /** A builder's users spend energy, given as the staked TRX that makes it. */
  async spend(who: Hex, amount: bigint) {
    await this.setUsage(who, (await this.usage(who)) + amount);
  }

  // ---- staking, by java-tron's rules ----

  async stake(owner: Hex, amount: bigint, kind = ENERGY): Promise<boolean> {
    if (amount < TRX || amount > (await this.balance(owner)) || kind > ENERGY) return false;
    await this.pay(owner, -amount);
    await this.add(amount, "free", owner, kind);
    return true;
  }

  async unstake(owner: Hex, amount: bigint, kind = ENERGY): Promise<boolean> {
    if (amount <= 0n || amount > (await this.get("free", owner, kind))) return false;
    if ((await this.waiting(owner)) >= MOST_UNSTAKES) return false;
    await this.settle(owner);
    await this.withdrawUnstaked(owner);
    const n = await this.get("unstakes", owner);
    await this.set(amount, "unstake", owner, n);
    await this.set(BigInt(this.now) + this.unstakeDays * BigInt(DAY), "unstakeAt", owner, n);
    await this.set(n + 1n, "unstakes", owner);
    await this.add(-amount, "free", owner, kind);

    const [votes, power] = [await this.get("votes", owner), (await this.power(owner)) / TRX];
    if (votes > power) await this.set(power, "votes", owner);
    return true;
  }

  async withdrawUnstaked(owner: Hex): Promise<bigint> {
    let total = 0n;
    for (let i = 0n; i < (await this.get("unstakes", owner)); i++) {
      if ((await this.get("unstakeAt", owner, i)) > BigInt(this.now)) continue;
      total += await this.get("unstake", owner, i);
      await this.set(0n, "unstake", owner, i);
    }
    await this.pay(owner, total);
    return total;
  }

  async waiting(owner: Hex): Promise<bigint> {
    let count = 0n;
    for (let i = 0n; i < (await this.get("unstakes", owner)); i++) {
      if ((await this.get("unstakeAt", owner, i)) > BigInt(this.now)) count++;
    }
    return count;
  }

  async lend(owner: Hex, to: Hex, amount: bigint, kind = ENERGY): Promise<boolean> {
    const receiver = createAddressFromString(to);
    const free = kind === ENERGY ? await this.lendable(owner) : await this.get("free", owner, BANDWIDTH);
    if (amount < TRX || amount > free || to === owner) return false;
    if (!(await this.state.getAccount(receiver)) || (await this.state.getCode(receiver)).length > 0) return false;
    await this.add(-amount, "free", owner, kind);
    await this.add(amount, "out", owner, kind);
    await this.add(amount, "lent", owner, to, kind);
    await this.add(amount, "in", to, kind);
    return true;
  }

  async callBack(owner: Hex, from: Hex, amount: bigint, kind = ENERGY): Promise<boolean> {
    if (amount <= 0n || amount > (await this.get("lent", owner, from, kind))) return false;
    if (kind === ENERGY) {
      const used = await this.usage(from);
      const whole = (await this.get("free", from, ENERGY)) + (await this.get("in", from, ENERGY));
      const spent = min(amount, (used * amount) / whole);
      await this.setUsage(from, used - spent);
      await this.setUsage(owner, (await this.usage(owner)) + spent);
    }
    await this.add(amount, "free", owner, kind);
    await this.add(-amount, "out", owner, kind);
    await this.add(-amount, "lent", owner, from, kind);
    await this.add(-amount, "in", from, kind);
    return true;
  }

  async vote(owner: Hex, names: Hex[], votes: bigint[]): Promise<boolean> {
    if (names.length !== votes.length || names.length > 30) return false;
    for (const name of names) if (!(await this.get("candidate", name))) return false;
    const sum = votes.reduce((a, b) => a + b, 0n);
    if (sum * TRX > (await this.power(owner))) return false;
    await this.settle(owner);
    await this.set(sum, "votes", owner);
    return true;
  }

  async withdrawReward(owner: Hex): Promise<bigint> {
    await this.settle(owner);
    const reward = await this.get("reward", owner);
    await this.set(0n, "reward", owner);
    await this.pay(owner, reward);
    return reward;
  }

  async candidate(): Promise<Hex> {
    const who = await this.person();
    await this.set(1n, "candidate", who);
    return who;
  }

  async power(who: Hex): Promise<bigint> {
    let sum = 0n;
    for (const kind of [BANDWIDTH, ENERGY]) sum += (await this.get("free", who, kind)) + (await this.get("out", who, kind));
    return sum;
  }

  async lendable(who: Hex): Promise<bigint> {
    const borne = max(0n, (await this.usage(who)) - (await this.get("in", who, ENERGY)));
    return max(0n, (await this.get("free", who, ENERGY)) - borne);
  }

  private async owed(owner: Hex): Promise<bigint> {
    return ((await this.get("votes", owner)) * ((await this.get("index")) - (await this.get("seen", owner)))) / PER_VOTE;
  }

  private async settle(owner: Hex) {
    await this.add(await this.owed(owner), "reward", owner);
    await this.set(await this.get("index"), "seen", owner);
  }

  private async usage(who: Hex): Promise<bigint> {
    const age = BigInt(this.now) - (await this.get("usageAt", who));
    return age >= BigInt(DAY) ? 0n : ((await this.get("usage", who)) * (BigInt(DAY) - age)) / BigInt(DAY);
  }

  private async setUsage(who: Hex, amount: bigint) {
    await this.set(amount, "usage", who);
    await this.set(BigInt(this.now), "usageAt", who);
  }

  private async pay(who: Hex, amount: bigint) {
    await this.state.modifyAccountFields(createAddressFromString(who), { balance: (await this.balance(who)) + amount });
  }

  // The ledger lives in the storage of an account of its own, so a call that fails undoes it like any other state.
  async get(...key: (string | bigint)[]): Promise<bigint> {
    return bytesToBigInt(await this.state.getStorage(LEDGER, toBytes(keccak256(toBytes(key.join(":"))))));
  }

  private async set(value: bigint, ...key: (string | bigint)[]) {
    if (value < 0n) throw new Error(`${key.join(":")} fell below zero`);
    await this.state.putStorage(LEDGER, toBytes(keccak256(toBytes(key.join(":")))), value === 0n ? new Uint8Array() : bigIntToBytes(value));
  }

  private async add(change: bigint, ...key: (string | bigint)[]) {
    await this.set((await this.get(...key)) + change, ...key);
  }

  // ---- contracts ----

  async deploy(name: string, from: Hex, args: unknown[] = []): Promise<Contract> {
    const { abi, bytecode } = JSON.parse(readFileSync(new URL(`../build/${name}.json`, import.meta.url), "utf8")) as { abi: Abi; bytecode: string };
    this.known = [...this.known, ...abi];
    const { createdAddress } = await this.run(from, undefined, encodeDeployData({ abi, bytecode: `0x${bytecode}`, args }), 0n);
    return this.at(createdAddress!.toString() as Hex, abi);
  }

  at(address: Hex, abi: Abi): Contract {
    const run = async (from: Hex, name: string, args: unknown[], value: bigint, isStatic: boolean, signer = from) => {
      const { execResult } = await this.run(from, address, encodeFunctionData({ abi, functionName: name, args }), value, isStatic, signer);
      const raw = bytesToHex(execResult.returnValue) as Hex;
      const result = raw === "0x" ? undefined : decodeFunctionResult({ abi, functionName: name, data: raw });
      const events = (execResult.logs ?? []).map(([, topics, data]) => {
        const event = decodeEventLog({ abi: this.known, topics: topics.map((topic) => bytesToHex(topic)) as [Hex], data: bytesToHex(data) as Hex });
        return { name: event.eventName as unknown as string, args: event.args as any };
      });
      return { result, events, gas: execResult.executionGasUsed };
    };
    return {
      address,
      send: (from, name, args = [], value = 0n, signer = from) => run(from, name, args, value, false, signer),
      view: async (name, args = []) => (await run("0x0000000000000000000000000000000000000001", name, args, 0n, true)).result,
    };
  }

  private async run(from: Hex, to: Hex | undefined, data: Hex, value: bigint, isStatic = false, signer = from) {
    const caller = createAddressFromString(from);
    const done = await this.evm.runCall({
      caller,
      origin: createAddressFromString(signer),
      ...(to && { to: createAddressFromString(to) }),
      data: hexToBytes(data),
      value,
      isStatic,
      gasLimit: 100_000_000n,
      block: {
        header: {
          number: 1n,
          coinbase: new Address(new Uint8Array(20)),
          timestamp: BigInt(this.now),
          difficulty: 0n,
          prevRandao: new Uint8Array(32),
          gasLimit: 100_000_000n,
          getBlobGasPrice: () => undefined,
        },
      },
    });
    const failure = done.execResult.exceptionError;
    if (failure) {
      const raw = bytesToHex(done.execResult.returnValue) as Hex;
      if (raw === "0x") throw new Error(failure.error);
      const { errorName, args } = decodeErrorResult({ abi: this.known, data: raw });
      throw new Error(`${errorName}(${(args ?? []).join(", ")})`);
    }
    return done;
  }
}

export const same = (a: Hex, b: Hex) => getAddress(a) === getAddress(b);
