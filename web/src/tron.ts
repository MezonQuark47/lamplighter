import { type Abi, type ContractFunctionArgs, type ContractFunctionName, type ContractFunctionReturnType, type Hex, decodeErrorResult, decodeFunctionResult, encodeFunctionData, sha256 } from "viem";

// Everything the site and the tools need from a TRON node, over its plain HTTP interface.

export const TRX = 1_000_000n;
export const NOBODY: Hex = `0x${"0".repeat(40)}`;

const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

const checksum = (hex: string) => sha256(sha256(`0x${hex}`)).slice(2, 10);

/** 0x… to the T… form people know. */
export function toBase58(address: Hex): string {
  const hex = "41" + address.slice(2).toLowerCase();
  let rest = BigInt("0x" + hex + checksum(hex));
  let text = "";
  while (rest > 0n) {
    text = ALPHABET[Number(rest % 58n)] + text;
    rest /= 58n;
  }
  return text;
}

export function fromBase58(text: string): Hex | null {
  let sum = 0n;
  for (const letter of text) {
    const digit = ALPHABET.indexOf(letter);
    if (digit < 0) return null;
    sum = sum * 58n + BigInt(digit);
  }
  const hex = sum.toString(16);
  if (hex.length !== 50 || !hex.startsWith("41") || checksum(hex.slice(0, 42)) !== hex.slice(42)) return null;
  return `0x${hex.slice(2, 42)}`;
}

const tronHex = (address: Hex) => "41" + address.slice(2);
export const fromTronHex = (address: string): Hex => `0x${address.slice(2)}`;

export interface Transaction {
  txID: string;
  raw_data: unknown;
  raw_data_hex: string;
  signature?: string[];
}

export interface Signer {
  address: Hex;
  sign(transaction: Transaction): Promise<Transaction>;
}

export interface Receipt {
  id: string;
  block: number;
  /** Energy the call used, and how much of it the contract's builder and the caller's own stake paid. */
  energy: number;
  byBuilder: number;
  byCaller: number;
  /** Everything the network took from the caller's balance, in sun. */
  burned: number;
  created?: Hex;
}

/** What a call would take from the caller's balance, in sun. */
export interface Burn {
  /** For energy that neither the builder nor the caller's stake covers. */
  energy: bigint;
  /** For more bytes than the account can send for free right now. TRON lets nobody pay that for somebody else. */
  bandwidth: bigint;
}

export interface Account {
  exists: boolean;
  balance: bigint;
  /** Staked for energy and still at home, in sun. */
  free: bigint;
  lent: bigint;
  /** Staked for bandwidth, lent out or not. */
  bandwidth: bigint;
  votes: { who: Hex; count: number }[];
  unstaking: { amount: bigint; at: number }[];
}

export interface Resources {
  energy: number;
  energyUsed: number;
  /** Energy one staked TRX makes in a day, on this network today. */
  perTrx: number;
}

export interface Happening<T> {
  at: number;
  id: string;
  args: T;
}

export class ChainError extends Error {}

/** What TRON counts on top of the raw transaction: the fee limit, the signature, and 64 bytes for the result. */
const WRAPPING = 140;

export class Tron {
  readonly url: string;
  /** What the network burns for one energy that nobody has staked for, in sun. */
  energyPrice = 100n;
  /** And for one byte that is not free. */
  bytePrice = 1000n;
  /** Many nodes answer for a public network, and for a moment some are a block behind the one that confirmed a
   *  transaction. How long to give them before the next step builds on it, in ms. */
  settle = 0;

  constructor(url: string) {
    this.url = url;
  }

  async post(path: string, body: object): Promise<any> {
    for (let attempt = 0; ; attempt++) {
      const response = await fetch(this.url + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      if (response.ok) return response.json();
      if (attempt === 3 || (response.status !== 429 && response.status < 500)) throw new ChainError(`The TRON node answered ${response.status}`);
      await pause(600 * 2 ** attempt);
    }
  }

  async read<const A extends Abi, N extends ContractFunctionName<A, "view" | "pure">>(
    abi: A,
    contract: Hex,
    name: N,
    args: ContractFunctionArgs<A, "view" | "pure", N>,
  ): Promise<ContractFunctionReturnType<A, "view" | "pure", N>> {
    const { data } = await this.simulate(abi, NOBODY, contract, name, args as readonly unknown[], 0n);
    return decodeFunctionResult({ abi, functionName: name, data } as any) as any;
  }

  /** Runs a call without sending it. Throws what the contract would throw. */
  async simulate(abi: Abi, from: Hex, contract: Hex, name: string, args: readonly unknown[], value: bigint) {
    const answer = await this.post("/wallet/triggerconstantcontract", {
      owner_address: tronHex(from),
      contract_address: tronHex(contract),
      data: encodeFunctionData({ abi, functionName: name, args } as any).slice(2),
      call_value: Number(value),
    });
    const data: Hex = `0x${answer.constant_result?.[0] ?? ""}`;
    if (!answer.result?.result || answer.transaction?.ret?.[0]?.ret === "FAILED") {
      throw new ChainError(reason(abi, data) ?? text(answer.result?.message) ?? "The call would fail");
    }
    return { data, energy: Number(answer.energy_used), bytes: (answer.transaction?.raw_data_hex ?? "").length / 2 + WRAPPING };
  }

  /** What a call would burn right now, after the builder and the caller's stake have paid their part. */
  async burn(abi: Abi, from: Hex, contract: Hex, name: string, args: readonly unknown[] = [], value = 0n): Promise<Burn> {
    const [{ energy, bytes }, terms, own, free] = await Promise.all([this.simulate(abi, from, contract, name, args, value), this.terms(contract), this.left(from), this.bandwidth(from)]);
    const lamp = terms && terms.deployer !== from ? Math.min((energy * (100 - terms.userPays)) / 100, terms.limit, await this.left(terms.deployer)) : 0;
    return {
      energy: BigInt(Math.ceil(Math.max(0, energy - lamp - own))) * this.energyPrice,
      bandwidth: bytes > free ? BigInt(bytes) * this.bytePrice : 0n,
    };
  }

  private async left(who: Hex) {
    const { energy, energyUsed } = await this.resources(who);
    return Math.max(0, energy - energyUsed);
  }

  /** `most` is the most TRX the caller may burn for energy, in sun. With 0 the call works only if the builder pays. */
  async write(signer: Signer, abi: Abi, contract: Hex, name: string, args: readonly unknown[] = [], { value = 0n, most = 150n * TRX } = {}): Promise<Receipt> {
    await this.simulate(abi, signer.address, contract, name, args, value);
    return this.act(signer, "/wallet/triggersmartcontract", {
      contract_address: tronHex(contract),
      data: encodeFunctionData({ abi, functionName: name, args } as any).slice(2),
      call_value: Number(value),
      fee_limit: Number(most),
    });
  }

  /** Any other kind of TRON transaction: staking, lending, voting, deploying. */
  async act(signer: Signer, path: string, body: object): Promise<Receipt> {
    const answer = await this.post(path, { owner_address: tronHex(signer.address), ...body });
    const transaction: Transaction = answer.transaction ?? answer;
    if (!transaction.txID) throw new ChainError(plain(answer.Error ?? text(answer.result?.message) ?? "The node refused to build the transaction"));
    const sent = await this.post("/wallet/broadcasttransaction", await signer.sign(transaction));
    if (!sent.result) throw new ChainError(plain(text(sent.message) ?? sent.code ?? "The node refused the transaction"));
    return this.receipt(transaction.txID);
  }

  stake = (signer: Signer, amount: bigint) => this.act(signer, "/wallet/freezebalancev2", { frozen_balance: Number(amount), resource: "ENERGY" });
  unstake = (signer: Signer, amount: bigint) => this.act(signer, "/wallet/unfreezebalancev2", { unfreeze_balance: Number(amount), resource: "ENERGY" });
  withdraw = (signer: Signer) => this.act(signer, "/wallet/withdrawexpireunfreeze", {});
  lend = (signer: Signer, to: Hex, amount: bigint) => this.act(signer, "/wallet/delegateresource", { receiver_address: tronHex(to), balance: Number(amount), resource: "ENERGY", lock: false });
  callBack = (signer: Signer, from: Hex, amount: bigint) => this.act(signer, "/wallet/undelegateresource", { receiver_address: tronHex(from), balance: Number(amount), resource: "ENERGY" });
  vote = (signer: Signer, votes: { who: Hex; count: number }[]) =>
    this.act(signer, "/wallet/votewitnessaccount", { votes: votes.map(({ who, count }) => ({ vote_address: tronHex(who), vote_count: count })) });

  async receipt(id: string): Promise<Receipt> {
    for (let attempt = 0; attempt < 60; attempt++) {
      const info = await this.post("/wallet/gettransactioninfobyid", { value: id });
      if (info.blockNumber) {
        await pause(this.settle);
        const spent = info.receipt ?? {};
        if (info.result === "FAILED") throw new ChainError(plain(text(info.resMessage) ?? spent.result ?? "The transaction failed"));
        return {
          id,
          block: info.blockNumber,
          energy: spent.energy_usage_total ?? 0,
          byBuilder: spent.origin_energy_usage ?? 0,
          byCaller: spent.energy_usage ?? 0,
          burned: info.fee ?? 0,
          ...(info.contract_address && { created: fromTronHex(info.contract_address) }),
        };
      }
      await pause(attempt < 6 ? 500 : 1500);
    }
    throw new ChainError("The transaction was sent, but the network has not confirmed it yet");
  }

  async account(address: Hex): Promise<Account> {
    const found = await this.post("/wallet/getaccount", { address: tronHex(address) });
    const staked = (kind: string | undefined) => BigInt((found.frozenV2 ?? []).find((entry: any) => entry.type === kind)?.amount ?? 0);
    return {
      exists: Boolean(found.address),
      balance: BigInt(found.balance ?? 0),
      free: staked("ENERGY"),
      lent: BigInt(found.account_resource?.delegated_frozenV2_balance_for_energy ?? 0),
      bandwidth: staked(undefined) + BigInt(found.delegated_frozenV2_balance_for_bandwidth ?? 0),
      votes: (found.votes ?? []).map((vote: any) => ({ who: fromTronHex(vote.vote_address), count: vote.vote_count })),
      unstaking: (found.unfrozenV2 ?? []).filter((entry: any) => entry.unfreeze_amount).map((entry: any) => ({ amount: BigInt(entry.unfreeze_amount), at: entry.unfreeze_expire_time ?? 0 })),
    };
  }

  async resources(address: Hex): Promise<Resources> {
    const found = await this.post("/wallet/getaccountresource", { address: tronHex(address) });
    return {
      energy: found.EnergyLimit ?? 0,
      energyUsed: found.EnergyUsed ?? 0,
      perTrx: (found.TotalEnergyLimit ?? 0) / (found.TotalEnergyWeight || 1),
    };
  }

  /** How long it takes until all the energy an account has used is back, in ms. It comes back evenly. */
  async recovery(address: Hex): Promise<number> {
    const { account_resource: found } = await this.post("/wallet/getaccount", { address: tronHex(address) });
    // Counted in blocks of three seconds, or in thousandths of one. Who has not used any yet has a whole day.
    return (found?.energy_window_size || 28_800) * (found?.energy_window_optimized ? 3 : 3_000);
  }

  /** The longest transaction an account can send for free right now. It comes out of the stake or out of the daily 600 bytes, never out of both. */
  async bandwidth(address: Hex): Promise<number> {
    const found = await this.post("/wallet/getaccountnet", { address: tronHex(address) });
    return Math.max((found.freeNetLimit ?? 0) - (found.freeNetUsed ?? 0), (found.NetLimit ?? 0) - (found.NetUsed ?? 0));
  }

  /** The most an account can lend right now: its stake minus what its own use still ties up. */
  async lendable(address: Hex): Promise<bigint> {
    return BigInt((await this.post("/wallet/getcandelegatedmaxsize", { owner_address: tronHex(address), type: 1 })).max_size ?? 0);
  }

  /** Everybody who lends something to this account. */
  async lenders(address: Hex): Promise<Hex[]> {
    const found = await this.post("/wallet/getdelegatedresourceaccountindexv2", { value: tronHex(address) });
    return (found.fromAccounts ?? []).map(fromTronHex);
  }

  /** How a contract splits the energy bill between the account that deployed it and the people who use it. */
  async terms(contract: Hex): Promise<{ deployer: Hex; userPays: number; limit: number } | null> {
    const found = await this.post("/wallet/getcontract", { value: tronHex(contract) });
    if (!found.origin_address) return null;
    return { deployer: fromTronHex(found.origin_address), userPays: found.consume_user_resource_percent ?? 0, limit: found.origin_energy_limit ?? 0 };
  }

  /** The newest events of one kind, newest first. */
  async events<T>(contract: Hex, name: string, limit = 50): Promise<Happening<T>[]> {
    const response = await fetch(`${this.url}/v1/contracts/${toBase58(contract)}/events?event_name=${name}&limit=${limit}&order_by=block_timestamp,desc`);
    if (!response.ok) throw new ChainError(`The TRON node answered ${response.status}`);
    const { data } = await response.json();
    return (data as any[]).map((event) => ({ at: event.block_timestamp, id: event.transaction_id, args: event.result }));
  }
}

export const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function text(hex: string | undefined): string | undefined {
  if (!hex) return undefined;
  if (!/^([0-9a-f]{2})+$/i.test(hex)) return hex;
  return new TextDecoder().decode(Uint8Array.from(hex.match(/../g)!, (byte) => parseInt(byte, 16)));
}

const plain = (message: string) => message.replace(/^.*(Exception|error) ?: ?/i, "").trim();

function reason(abi: Abi, data: Hex): string | undefined {
  try {
    const { errorName, args } = decodeErrorResult({ abi, data });
    return errorName === "Error" ? String(args?.[0]) : `${errorName}(${(args ?? []).join(", ")})`;
  } catch {
    return undefined;
  }
}
