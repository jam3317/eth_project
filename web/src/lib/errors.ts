/**
 * Turn contract reverts and wallet errors into readable Korean messages (FR-W08).
 */
import { Interface } from "ethers";
import { AUCTION_ABI } from "./chain";

const MESSAGES: Record<string, string> = {
  InvalidParams: "입력값이 허용 범위를 벗어났습니다. (최저가·보증금 > 0, 기간 1분~30일, 빈 약정 불가)",
  AuctionNotFound: "존재하지 않는 경매입니다.",
  NotSeller: "판매자만 할 수 있는 작업입니다.",
  AuctionNotActive: "이미 종료되었거나 취소된 경매입니다.",
  CannotCancel: "입찰이 1건이라도 있으면 취소할 수 없습니다.",
  NotInCommitPhase: "입찰 접수 기간이 아닙니다.",
  NotInRevealPhase: "입찰 공개 기간이 아닙니다.",
  NotEnded: "아직 공개 기간이 끝나지 않았습니다.",
  NotFinalized: "경매가 확정된 뒤에 인출할 수 있습니다.",
  WrongDeposit: "보증금 금액이 정확하지 않습니다.",
  WrongPayment: "송금액이 공개한 입찰 금액과 다릅니다.",
  AlreadyCommitted: "이 경매에는 이미 입찰했습니다. (주소당 1회)",
  SellerCannotBid: "판매자는 자기 경매에 입찰할 수 없습니다.",
  NoCommitment: "이 주소로 접수된 입찰이 없습니다.",
  AlreadyRevealed: "이미 공개한 입찰입니다.",
  InvalidReveal: "금액 또는 비밀값이 입찰 때와 다릅니다. 저장한 값을 다시 확인해 주세요.",
  BelowMinBid: "입찰 금액이 최저 입찰가보다 낮아 무효입니다.",
  NothingToWithdraw: "인출할 금액이 없습니다.",
  TransferFailed: "송금에 실패했습니다. 받는 주소가 ETH를 받을 수 없는지 확인해 주세요.",
  ReentrancyGuardReentrantCall: "동시에 여러 번 인출할 수 없습니다.",
};

const iface = new Interface(AUCTION_ABI);

/** Finds the revert data (0x…) anywhere inside a nested ethers / wallet error. */
function findRevertData(err: unknown, depth = 0): string | undefined {
  if (!err || typeof err !== "object" || depth > 5) return undefined;
  const e = err as Record<string, unknown>;
  if (typeof e.data === "string" && e.data.startsWith("0x") && e.data.length >= 10) return e.data;
  for (const key of ["error", "info", "data", "cause"]) {
    const found = findRevertData(e[key], depth + 1);
    if (found) return found;
  }
  return undefined;
}

export function errorName(err: unknown): string | undefined {
  const e = err as { revert?: { name?: string } } | undefined;
  if (e?.revert?.name) return e.revert.name;
  const data = findRevertData(err);
  if (!data) return undefined;
  try {
    return iface.parseError(data)?.name;
  } catch {
    return undefined;
  }
}

export function friendlyError(err: unknown): string {
  const e = err as { code?: string | number; shortMessage?: string; message?: string };
  if (e?.code === "ACTION_REJECTED" || e?.code === 4001) return "지갑에서 서명을 취소했습니다.";
  const name = errorName(err);
  if (name) return MESSAGES[name] ?? `컨트랙트가 거부했습니다: ${name}`;
  if (e?.code === "INSUFFICIENT_FUNDS") return "지갑 잔액이 부족합니다.";
  return e?.shortMessage ?? e?.message ?? String(err);
}
