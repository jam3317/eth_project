/**
 * W4 — one auction. The action area changes with the phase (spec 8.2):
 *   COMMIT → seal a bid · REVEAL → open it · ENDED → finalize · FINALIZED/FAILED → withdraw
 */
import { useEffect, useMemo, useState } from "react";
import { formatEther, parseEther, ZeroHash } from "ethers";
import { auctionContract, fetchAuction, fetchBid, phaseOf, type AuctionView, type BidView } from "../lib/chain";
import { computeCommitment, isNonce, newNonce } from "../lib/commitment";
import { useAsync, useNow, useTx } from "../lib/hooks";
import { downloadJson, findSecret, makeSecret, saveSecret } from "../lib/storage";
import { useWallet } from "../lib/wallet";
import { dateTime, eth, remaining, sameAddress, shortHash, ZERO_ADDRESS } from "../lib/format";
import { CONFIG } from "../config";
import { Address, Card, Field, Notice, PhaseBadge, Row, TxStatus } from "../components/ui";
import { ImportSecret } from "../components/ImportSecret";

export function AuctionDetail({ id }: { id: bigint }) {
  const now = useNow();
  const wallet = useWallet();
  const auction = useAsync(() => fetchAuction(id), [id]);
  const myBid = useAsync(
    () => (wallet.account ? fetchBid(id, wallet.account) : Promise.resolve(undefined)),
    [id, wallet.account],
  );
  const revealedCount = useAsync(async () => {
    const c = auctionContract();
    return (await c.queryFilter(c.filters.BidRevealed(id), CONFIG.deployBlock)).length;
  }, [id]);

  const a = auction.data;
  const phase = a ? phaseOf(a, now) : undefined;

  // When the phase flips (e.g. COMMIT → REVEAL), reload so the action area is fresh.
  useEffect(() => {
    if (phase) {
      auction.reload();
      myBid.reload();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase]);

  const reloadAll = () => {
    auction.reload();
    myBid.reload();
    revealedCount.reload();
    wallet.refreshBalance();
  };

  if (auction.error) return <Notice kind="error">경매 #{id.toString()}를 불러오지 못했습니다: {auction.error}</Notice>;
  if (!a || !phase) return <p className="muted">불러오는 중…</p>;

  const nearDeadline = Math.abs(now - a.commitEnd) < 60 || Math.abs(now - a.revealEnd) < 60;
  const isSeller = sameAddress(wallet.account, a.seller);

  return (
    <div className="stack">
      <Card
        title={
          <>
            경매 #{id.toString()} <PhaseBadge phase={phase} />
          </>
        }
        actions={
          <a className="button secondary" href={`#/verify/${id}`}>
            검증자 뷰
          </a>
        }
      >
        <h3 className="auction-title">{a.metadataURI || "(품목 정보 없음)"}</h3>
        <dl className="rows">
          <Row label="판매자">
            <Address value={a.seller} /> {isSeller && <span className="tag">나</span>}
          </Row>
          <Row label="최저 입찰가">{eth(a.minBid)}</Row>
          <Row label="보증금">{eth(a.deposit)}</Row>
          <Row label="입찰 접수 마감">
            {dateTime(a.commitEnd)} {phase === "COMMIT" && <b>({remaining(a.commitEnd - now)} 남음)</b>}
          </Row>
          <Row label="입찰 공개 마감">
            {dateTime(a.revealEnd)} {phase === "REVEAL" && <b>({remaining(a.revealEnd - now)} 남음)</b>}
          </Row>
          <Row label="접수 / 공개">
            {a.bidCount}건 / {revealedCount.data ?? "…"}건
          </Row>
          {a.metadataHash !== ZeroHash && (
            <Row label="품목 정보 해시">
              <code title={a.metadataHash}>{shortHash(a.metadataHash)}</code>
            </Row>
          )}
          {(phase === "REVEAL" || phase === "ENDED") && a.highestBidder !== ZERO_ADDRESS && (
            <Row label="현재 최고가 (공개된 범위)">
              {eth(a.highestBid)} · <Address value={a.highestBidder} />
            </Row>
          )}
        </dl>
        {nearDeadline && (phase === "COMMIT" || phase === "REVEAL" || phase === "ENDED") && (
          <Notice kind="warn">마감 1분 전후입니다. 단계는 내 시계가 아니라 트랜잭션이 포함된 블록 시각으로 판정됩니다.</Notice>
        )}
      </Card>

      {!wallet.account && <Notice kind="warn">조회만 가능한 상태예요. 입찰하려면 오른쪽 위에서 지갑을 연결해 주세요.</Notice>}

      {phase === "COMMIT" && isSeller && a.bidCount === 0 && <CancelPanel id={id} onDone={reloadAll} />}
      {phase === "COMMIT" && isSeller && a.bidCount > 0 && <Notice>판매자는 자기 경매에 입찰할 수 없어요. 입찰이 들어와서 취소도 할 수 없습니다.</Notice>}
      {phase === "COMMIT" && !isSeller && <CommitPanel a={a} bid={myBid.data} onDone={reloadAll} />}
      {phase === "REVEAL" && <RevealPanel a={a} bid={myBid.data} onDone={reloadAll} />}
      {phase === "ENDED" && <FinalizePanel id={id} onDone={reloadAll} />}
      {(phase === "FINALIZED" || phase === "FAILED") && <ResultPanel a={a} bid={myBid.data} onDone={reloadAll} />}
      {phase === "CANCELLED" && <Notice>판매자가 취소한 경매입니다.</Notice>}
    </div>
  );
}

// ---------------------------------------------------------------------------

function useSendGuard() {
  const wallet = useWallet();
  if (!wallet.account) return "지갑을 연결해 주세요.";
  if (wallet.wrongNetwork) return `지갑 네트워크를 ${CONFIG.chainName}(으)로 바꿔 주세요.`;
  return undefined;
}

function CancelPanel({ id, onDone }: { id: bigint; onDone: () => void }) {
  const wallet = useWallet();
  const tx = useTx(onDone);
  return (
    <Card title="판매자 메뉴">
      <p className="muted">아직 입찰이 없어서 취소할 수 있어요. 첫 입찰이 들어오면 취소할 수 없습니다.</p>
      <button
        className="button danger"
        disabled={tx.busy}
        onClick={() => tx.run("경매 취소", async () => auctionContract(await wallet.getSigner()).cancelAuction(id))}
      >
        경매 취소
      </button>
      <TxStatus state={tx.state} />
    </Card>
  );
}

/** Seal a bid: amount → random nonce → commitment preview → save secret → send with deposit. */
function CommitPanel({ a, bid, onDone }: { a: AuctionView; bid?: BidView; onDone: () => void }) {
  const wallet = useWallet();
  const guard = useSendGuard();
  const tx = useTx(onDone);
  const [amountText, setAmountText] = useState("");
  const [nonce] = useState(newNonce);
  const [confirmed, setConfirmed] = useState(false);

  const amount = useMemo(() => {
    try {
      const v = parseEther(amountText.trim() || "x");
      return v > 0n ? v : undefined;
    } catch {
      return undefined;
    }
  }, [amountText]);

  if (bid && bid.commitIndex > 0) {
    return (
      <Card title="내 입찰">
        <Notice kind="ok">
          ✅ 입찰 접수 완료 (접수 순번 #{bid.commitIndex}). 공개 기간이 시작되면 이 화면에서 공개하세요.
        </Notice>
        <Row label="내 약정 해시">
          <code>{shortHash(bid.commitment)}</code>
        </Row>
      </Card>
    );
  }

  const commitment = amount && wallet.account ? computeCommitment(a.id, wallet.account, amount, nonce) : undefined;
  const secret = amount && wallet.account ? makeSecret(a.id, wallet.account, amount, nonce) : undefined;
  const belowMin = amount !== undefined && amount < a.minBid;

  async function send() {
    if (!secret || !commitment) return;
    // FR-W04: store the secret BEFORE the transaction leaves the browser.
    saveSecret(secret);
    await tx.run("입찰 봉인", async () =>
      auctionContract(await wallet.getSigner()).commitBid(a.id, commitment, { value: a.deposit }),
    );
  }

  return (
    <Card title="입찰 봉인 (Commit)">
      <p className="muted">
        금액은 지금 공개되지 않아요. 금액과 비밀값으로 만든 <b>해시</b>와 보증금 {eth(a.deposit)}만 전송됩니다.
      </p>
      <Field label="입찰 금액 (ETH)" hint={`최저 입찰가 ${eth(a.minBid)} 이상`}>
        <input value={amountText} onChange={(e) => setAmountText(e.target.value)} inputMode="decimal" placeholder="0.12" />
      </Field>
      {belowMin && <Notice kind="warn">최저 입찰가보다 낮으면 공개할 때 무효(BelowMinBid)가 됩니다.</Notice>}

      {commitment && secret && (
        <>
          <dl className="rows">
            <Row label="비밀값 (nonce)">
              <code className="wrap">{nonce}</code>
            </Row>
            <Row label="약정 해시 (전송될 값)">
              <code className="wrap">{commitment}</code>
            </Row>
          </dl>
          <Notice kind="warn">
            <b>이 값을 잃으면 입찰을 공개할 수 없고, 보증금도 돌려받을 수 없습니다.</b> 전송 전에 이 브라우저에 자동 저장되며,
            아래에서 복사하거나 파일로 내려받아 두세요.
          </Notice>
          <div className="button-row">
            <button className="button secondary" onClick={() => navigator.clipboard.writeText(JSON.stringify(secret, null, 2))}>
              비밀값 복사
            </button>
            <button className="button secondary" onClick={() => downloadJson(`bid-auction${a.id}-${wallet.account?.slice(2, 8)}.json`, secret)}>
              JSON 다운로드
            </button>
          </div>
          <label className="check">
            <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
            비밀값을 저장했고, 잃으면 보증금을 돌려받지 못한다는 것을 이해했습니다.
          </label>
        </>
      )}

      {guard && <Notice kind="warn">{guard}</Notice>}
      <button className="button" disabled={!!guard || !commitment || !confirmed || tx.busy} onClick={send}>
        보증금 {formatEther(a.deposit)} ETH와 함께 입찰 보내기
      </button>
      <TxStatus state={tx.state} />
    </Card>
  );
}

/** Open a sealed bid: fill amount + nonce from storage (or import), check the hash locally, pay the amount. */
function RevealPanel({ a, bid, onDone }: { a: AuctionView; bid?: BidView; onDone: () => void }) {
  const wallet = useWallet();
  const guard = useSendGuard();
  const tx = useTx(onDone);
  const [version, setVersion] = useState(0);
  const stored = useMemo(
    () => (wallet.account ? findSecret(a.id, wallet.account) : undefined),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [a.id, wallet.account, version],
  );
  const [amountText, setAmountText] = useState("");
  const [nonce, setNonce] = useState("");

  useEffect(() => {
    if (stored) {
      setAmountText(formatEther(BigInt(stored.amountWei)));
      setNonce(stored.nonce);
    }
  }, [stored]);

  if (!wallet.account) return null;
  if (!bid || bid.commitIndex === 0) return <Notice>이 경매에 입찰하지 않았어요. 공개 기간에는 새로 입찰할 수 없습니다.</Notice>;
  if (bid.revealed)
    return (
      <Card title="내 입찰">
        <Notice kind="ok">✅ 공개 완료: {eth(bid.amount)}. 공개 기간이 끝나면 누구나 확정할 수 있어요.</Notice>
      </Card>
    );

  let amount: bigint | undefined;
  try {
    amount = parseEther(amountText.trim() || "x");
  } catch {
    amount = undefined;
  }
  const local = amount !== undefined && isNonce(nonce) ? computeCommitment(a.id, wallet.account, amount, nonce.trim()) : undefined;
  const matches = local !== undefined && local === bid.commitment;

  return (
    <Card title="입찰 공개 (Reveal)">
      <p className="muted">
        입찰 때의 금액과 비밀값을 공개하고, <b>입찰 금액을 함께 송금</b>합니다. 낙찰되지 않으면 확정 후 전액 돌려받아요.
      </p>
      {stored ? (
        <Notice kind="ok">이 브라우저에 저장된 비밀값으로 자동 입력했어요.</Notice>
      ) : (
        <Notice kind="warn">저장된 비밀값이 없어요. JSON을 불러오거나 직접 입력해 주세요.</Notice>
      )}
      <div className="grid-2">
        <Field label="입찰 금액 (ETH)">
          <input value={amountText} onChange={(e) => setAmountText(e.target.value)} inputMode="decimal" />
        </Field>
        <Field label="비밀값 (nonce, 0x + 64자리)">
          <input value={nonce} onChange={(e) => setNonce(e.target.value)} spellCheck={false} />
        </Field>
      </div>
      {!stored && <ImportSecret onImported={() => setVersion((v) => v + 1)} />}
      {local && (
        <Notice kind={matches ? "ok" : "error"}>
          {matches
            ? "✅ 입력값으로 계산한 해시가 온체인 약정과 일치합니다."
            : "❌ 입력값으로 계산한 해시가 온체인 약정과 다릅니다. 금액·비밀값을 확인해 주세요. (그대로 보내면 InvalidReveal)"}
        </Notice>
      )}
      {amount !== undefined && amount < a.minBid && matches && (
        <Notice kind="warn">최저 입찰가보다 낮은 금액이라 공개해도 무효(BelowMinBid)로 거부됩니다.</Notice>
      )}
      {guard && <Notice kind="warn">{guard}</Notice>}
      <button
        className="button"
        disabled={!!guard || !matches || tx.busy || amount === undefined}
        onClick={() =>
          tx.run("입찰 공개", async () =>
            auctionContract(await wallet.getSigner()).revealBid(a.id, amount!, nonce.trim(), { value: amount! }),
          )
        }
      >
        {amount !== undefined ? `${formatEther(amount)} ETH 송금하고 공개하기` : "공개하기"}
      </button>
      <TxStatus state={tx.state} />
    </Card>
  );
}

function FinalizePanel({ id, onDone }: { id: bigint; onDone: () => void }) {
  const wallet = useWallet();
  const guard = useSendGuard();
  const tx = useTx(onDone);
  return (
    <Card title="확정 (Finalize)">
      <p className="muted">공개 기간이 끝났어요. 누구나 확정 버튼을 눌러 결과를 기록할 수 있습니다.</p>
      {guard && <Notice kind="warn">{guard}</Notice>}
      <button
        className="button"
        disabled={!!guard || tx.busy}
        onClick={() => tx.run("경매 확정", async () => auctionContract(await wallet.getSigner()).finalizeAuction(id))}
      >
        확정하기
      </button>
      <TxStatus state={tx.state} />
    </Card>
  );
}

/** FINALIZED / FAILED: show the result and the money each person can pull out. */
function ResultPanel({ a, bid, onDone }: { a: AuctionView; bid?: BidView; onDone: () => void }) {
  const wallet = useWallet();
  const guard = useSendGuard();
  const tx = useTx(onDone);
  const isSeller = sameAddress(wallet.account, a.seller);
  const isWinner = a.status === "FINALIZED" && sameAddress(wallet.account, a.highestBidder);

  let mine: { text: string; payout?: bigint } | undefined;
  if (bid && bid.commitIndex > 0) {
    if (!bid.revealed) mine = { text: "공개하지 않은 입찰이라 보증금이 동결되었습니다. (인출 불가)" };
    else if (bid.withdrawn) mine = { text: "이미 인출했어요." };
    else if (isWinner) mine = { text: `🎉 낙찰! 입찰금은 판매자에게 가고, 보증금을 돌려받을 수 있어요.`, payout: a.deposit };
    else mine = { text: "낙찰되지 않았어요. 입찰금과 보증금을 모두 돌려받을 수 있어요.", payout: a.deposit + bid.amount };
  }

  return (
    <Card title={a.status === "FINALIZED" ? "낙찰 결과" : "유찰"}>
      {a.status === "FINALIZED" ? (
        <dl className="rows">
          <Row label="낙찰자">
            <Address value={a.highestBidder} /> {isWinner && <span className="tag">나</span>}
          </Row>
          <Row label="낙찰가">{eth(a.highestBid)}</Row>
        </dl>
      ) : (
        <p className="muted">유효한 공개 입찰이 없어 유찰되었습니다.</p>
      )}

      {mine && <Notice kind={mine.payout ? "ok" : "info"}>{mine.text}</Notice>}
      {mine?.payout !== undefined && (
        <button
          className="button"
          disabled={!!guard || tx.busy}
          onClick={() => tx.run("환급 인출", async () => auctionContract(await wallet.getSigner()).withdrawBid(a.id))}
        >
          {formatEther(mine.payout)} ETH 인출하기
        </button>
      )}

      {isSeller && a.status === "FINALIZED" && (
        <>
          {a.proceedsWithdrawn ? (
            <Notice>판매 대금을 이미 인출했어요.</Notice>
          ) : (
            <button
              className="button"
              disabled={!!guard || tx.busy}
              onClick={() => tx.run("대금 인출", async () => auctionContract(await wallet.getSigner()).withdrawProceeds(a.id))}
            >
              판매 대금 {formatEther(a.highestBid)} ETH 인출하기
            </button>
          )}
        </>
      )}
      {guard && (mine?.payout !== undefined || isSeller) && <Notice kind="warn">{guard}</Notice>}
      <TxStatus state={tx.state} />
    </Card>
  );
}
