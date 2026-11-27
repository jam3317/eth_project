/**
 * W6 — Verifier view (FR-W11). Rebuilds the auction from events only (FR-G04),
 * re-computes the winner independently, and checks a (bidder, amount, nonce) against its commitment.
 */
import { useState } from "react";
import { formatEther, getAddress, isAddress, parseEther, type EventLog } from "ethers";
import { auctionContract, fetchAuction, readProvider } from "../lib/chain";
import { computeCommitment, isNonce } from "../lib/commitment";
import { useAsync } from "../lib/hooks";
import { dateTime, eth, sameAddress, shortHash, ZERO_ADDRESS } from "../lib/format";
import { CONFIG } from "../config";
import { Address, Card, Field, Notice, Row, TxHash } from "../components/ui";

const EVENT_NAMES = [
  "AuctionCreated",
  "AuctionCancelled",
  "BidCommitted",
  "BidRevealed",
  "AuctionFinalized",
  "AuctionFailed",
  "Withdrawn",
  "ProceedsWithdrawn",
] as const;

const EVENT_LABEL: Record<string, string> = {
  AuctionCreated: "경매 생성",
  AuctionCancelled: "경매 취소",
  BidCommitted: "입찰 봉인",
  BidRevealed: "입찰 공개",
  AuctionFinalized: "낙찰 확정",
  AuctionFailed: "유찰 확정",
  Withdrawn: "환급 인출",
  ProceedsWithdrawn: "대금 인출",
};

interface TimelineItem {
  name: string;
  log: EventLog;
  time: number;
}

async function loadTimeline(id: bigint): Promise<TimelineItem[]> {
  const c = auctionContract();
  const results = await Promise.all(EVENT_NAMES.map((n) => c.queryFilter(c.filters[n](id), CONFIG.deployBlock)));
  const logs = results.flat().filter((l): l is EventLog => "args" in l);
  logs.sort((x, y) => x.blockNumber - y.blockNumber || x.index - y.index);
  const times = new Map<number, number>();
  await Promise.all(
    [...new Set(logs.map((l) => l.blockNumber))].map(async (bn) => {
      const b = await readProvider.getBlock(bn);
      times.set(bn, b ? Number(b.timestamp) : 0);
    }),
  );
  return logs.map((log) => ({ name: log.eventName, log, time: times.get(log.blockNumber) ?? 0 }));
}

function describe(item: TimelineItem) {
  const a = item.log.args;
  switch (item.name) {
    case "AuctionCreated":
      return (
        <>
          판매자 <Address value={a.seller} /> · 최저가 {eth(a.minBid)} · 보증금 {eth(a.deposit)}
        </>
      );
    case "BidCommitted":
      return (
        <>
          #{a.commitIndex.toString()} <Address value={a.bidder} /> · 약정 <code title={a.commitment}>{shortHash(a.commitment)}</code>
        </>
      );
    case "BidRevealed":
      return (
        <>
          <Address value={a.bidder} /> · {eth(a.amount)}
        </>
      );
    case "AuctionFinalized":
      return (
        <>
          낙찰자 <Address value={a.winner} /> · {eth(a.amount)}
        </>
      );
    case "Withdrawn":
      return (
        <>
          <Address value={a.account} /> · {eth(a.amount)}
        </>
      );
    case "ProceedsWithdrawn":
      return (
        <>
          판매자 <Address value={a.seller} /> · {eth(a.amount)}
        </>
      );
    default:
      return null;
  }
}

/** The contract's winner rule, re-applied to the events: highest amount, tie → smaller commitIndex. */
function recomputeWinner(items: TimelineItem[]) {
  const index = new Map<string, bigint>();
  for (const i of items) if (i.name === "BidCommitted") index.set(i.log.args.bidder.toLowerCase(), i.log.args.commitIndex);
  let winner: { bidder: string; amount: bigint; index: bigint } | undefined;
  for (const i of items) {
    if (i.name !== "BidRevealed") continue;
    const bidder: string = i.log.args.bidder;
    const amount: bigint = i.log.args.amount;
    const idx = index.get(bidder.toLowerCase()) ?? 0n;
    if (!winner || amount > winner.amount || (amount === winner.amount && idx < winner.index)) winner = { bidder, amount, index: idx };
  }
  return winner;
}

export function Verifier({ id }: { id: bigint }) {
  const auction = useAsync(() => fetchAuction(id), [id]);
  const timeline = useAsync(() => loadTimeline(id), [id]);

  const [bidder, setBidder] = useState("");
  const [amountText, setAmountText] = useState("");
  const [nonce, setNonce] = useState("");

  if (auction.error || timeline.error) return <Notice kind="error">{auction.error ?? timeline.error}</Notice>;
  if (!auction.data || !timeline.data) return <p className="muted">이벤트를 불러오는 중…</p>;

  const a = auction.data;
  const items = timeline.data;
  const winner = recomputeWinner(items);
  const onChainWinner = a.highestBidder !== ZERO_ADDRESS ? a.highestBidder : undefined;
  const agrees = winner ? sameAddress(winner.bidder, onChainWinner) && winner.amount === a.highestBid : !onChainWinner;

  // Hash check tool
  let check: { ok: boolean; text: string } | undefined;
  if (isAddress(bidder) && isNonce(nonce) && amountText.trim()) {
    try {
      const local = computeCommitment(id, getAddress(bidder), parseEther(amountText.trim()), nonce.trim());
      const committed = items.find((i) => i.name === "BidCommitted" && sameAddress(i.log.args.bidder, bidder));
      if (!committed) check = { ok: false, text: `계산한 해시 ${shortHash(local)} — 이 주소의 입찰 기록이 없습니다.` };
      else if (committed.log.args.commitment === local) check = { ok: true, text: `✅ 일치: ${local}` };
      else check = { ok: false, text: `❌ 불일치: 계산 ${shortHash(local)} ≠ 온체인 ${shortHash(committed.log.args.commitment)}` };
    } catch {
      check = { ok: false, text: "금액 형식이 올바르지 않습니다." };
    }
  }

  return (
    <div className="stack">
      <Card
        title={`검증자 뷰 · 경매 #${id}`}
        actions={
          <a className="button secondary" href={`#/auction/${id}`}>
            경매로 돌아가기
          </a>
        }
      >
        <p className="muted">
          아래 내용은 서버 없이 블록체인 이벤트만으로 다시 만든 기록이에요. 누구든 같은 결과를 확인할 수 있습니다.
        </p>
        <dl className="rows">
          <Row label="이벤트로 다시 계산한 낙찰">
            {winner ? (
              <>
                <Address value={winner.bidder} /> · {eth(winner.amount)} (접수 순번 #{winner.index.toString()})
              </>
            ) : (
              "공개된 입찰 없음"
            )}
          </Row>
          <Row label="컨트랙트에 기록된 최고가">
            {onChainWinner ? (
              <>
                <Address value={onChainWinner} /> · {eth(a.highestBid)}
              </>
            ) : (
              "없음"
            )}
          </Row>
        </dl>
        <Notice kind={agrees ? "ok" : "error"}>
          {agrees ? "✅ 이벤트로 계산한 결과와 컨트랙트 기록이 일치합니다." : "❌ 결과가 일치하지 않습니다!"}
          {" "}규칙: 가장 높은 공개 금액, 같으면 먼저 봉인한 입찰.
        </Notice>
      </Card>

      <Card title={`이벤트 타임라인 (${items.length})`}>
        <ol className="timeline">
          {items.map((i) => (
            <li key={`${i.log.transactionHash}-${i.log.index}`}>
              <div className="timeline-head">
                <b>{EVENT_LABEL[i.name] ?? i.name}</b>
                <span className="muted small">{dateTime(i.time)}</span>
                <TxHash hash={i.log.transactionHash} />
              </div>
              <div className="small">{describe(i)}</div>
            </li>
          ))}
        </ol>
      </Card>

      <Card title="약정 해시 직접 확인">
        <p className="muted">
          입찰자의 주소·금액·비밀값을 넣으면 이 브라우저에서 해시를 계산해 온체인 약정과 비교해요. 값은 어디에도 전송되지 않습니다.
        </p>
        <div className="grid-3">
          <Field label="입찰자 주소">
            <input value={bidder} onChange={(e) => setBidder(e.target.value)} placeholder="0x…" spellCheck={false} />
          </Field>
          <Field label="금액 (ETH)">
            <input value={amountText} onChange={(e) => setAmountText(e.target.value)} inputMode="decimal" />
          </Field>
          <Field label="비밀값 (nonce)">
            <input value={nonce} onChange={(e) => setNonce(e.target.value)} placeholder="0x… (64자리)" spellCheck={false} />
          </Field>
        </div>
        {check && <Notice kind={check.ok ? "ok" : "error"}>{check.text}</Notice>}
        <p className="muted small">
          해시 규칙: keccak256(abi.encode(경매ID, 입찰자, 금액(wei), 비밀값)) · 총 공개 금액{" "}
          {formatEther(items.filter((i) => i.name === "BidRevealed").reduce((s, i) => s + (i.log.args.amount as bigint), 0n))} ETH
        </p>
      </Card>
    </div>
  );
}
