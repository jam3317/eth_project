import { formatEther } from "ethers";
import { CONFIG } from "../config";

export function eth(wei: bigint): string {
  // trim trailing zeros but keep at least one decimal place
  const s = formatEther(wei);
  return `${s} ETH`;
}

export function shortAddress(addr: string): string {
  return addr ? `${addr.slice(0, 6)}…${addr.slice(-4)}` : "";
}

export function shortHash(hash: string): string {
  return hash ? `${hash.slice(0, 10)}…${hash.slice(-6)}` : "";
}

export function dateTime(unix: number): string {
  return new Date(unix * 1000).toLocaleString("ko-KR", { hour12: false });
}

export function remaining(seconds: number): string {
  if (seconds <= 0) return "0초";
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  if (d > 0) return `${d}일 ${h}시간`;
  if (h > 0) return `${h}시간 ${m}분`;
  if (m > 0) return `${m}분 ${s}초`;
  return `${s}초`;
}

export function txUrl(hash: string): string | undefined {
  return CONFIG.explorer ? `${CONFIG.explorer}/tx/${hash}` : undefined;
}

export function addressUrl(addr: string): string | undefined {
  return CONFIG.explorer ? `${CONFIG.explorer}/address/${addr}` : undefined;
}

export function sameAddress(a?: string, b?: string): boolean {
  return !!a && !!b && a.toLowerCase() === b.toLowerCase();
}

export const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";
