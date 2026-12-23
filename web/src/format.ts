import type { Hex } from "viem";
import { TRX, toBase58 } from "./tron.ts";

const whole = new Intl.NumberFormat("en", { maximumFractionDigits: 0 });
const fine = new Intl.NumberFormat("en", { maximumFractionDigits: 2 });

export const count = (n: number) => whole.format(n);

export function trx(sun: bigint): string {
  const amount = Number(sun) / Number(TRX);
  const written = amount >= 100 ? whole.format(amount) : amount >= 0.01 || amount === 0 ? fine.format(amount) : amount.toFixed(6).replace(/0+$/, "");
  return `${written} TRX`;
}

export const short = (address: Hex) => {
  const text = toBase58(address);
  return `${text.slice(0, 5)}…${text.slice(-4)}`;
};

export const day = (ms: number) => new Intl.DateTimeFormat("en", { day: "numeric", month: "short", ...(new Date(ms).getFullYear() !== new Date().getFullYear() && { year: "numeric" }) }).format(ms);

export const clock = (ms: number) => new Intl.DateTimeFormat("en", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(ms);

export function ago(ms: number): string {
  const seconds = Math.max(0, (Date.now() - ms) / 1000);
  if (seconds < 90) return "just now";
  if (seconds < 5400) return `${Math.round(seconds / 60)} minutes ago`;
  if (seconds < 129_600) return `${Math.round(seconds / 3600)} hours ago`;
  return `${Math.round(seconds / 86_400)} days ago`;
}

export function until(ms: number): string {
  const seconds = Math.max(0, (ms - Date.now()) / 1000);
  const [d, h, m, s] = [Math.floor(seconds / 86_400), Math.floor(seconds / 3600) % 24, Math.floor(seconds / 60) % 60, Math.floor(seconds) % 60];
  if (d) return `${d} d ${h} h`;
  if (h) return `${h} h ${m} min`;
  return m ? `${m} min ${s} s` : `${s} s`;
}

export const plural = (n: number, one: string, many = `${one}s`) => `${count(n)} ${n === 1 ? one : many}`;
