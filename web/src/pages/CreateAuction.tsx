/** W3 — seller form. Durations are entered in minutes. */
import { useState, type FormEvent } from "react";
import { keccak256, parseEther, toUtf8Bytes, ZeroHash } from "ethers";
import { auctionContract } from "../lib/chain";
import { useTx } from "../lib/hooks";
import { useWallet } from "../lib/wallet";
import { Card, Field, Notice, TxStatus } from "../components/ui";

const MAX_MINUTES = 30 * 24 * 60;

export function CreateAuction() {
  const wallet = useWallet();
  const [uri, setUri] = useState("");
  const [description, setDescription] = useState("");
  const [minBid, setMinBid] = useState("0.01");
  const [deposit, setDeposit] = useState("0.001");
  const [commitMin, setCommitMin] = useState("5");
  const [revealMin, setRevealMin] = useState("5");
  const [formError, setFormError] = useState<string>();

  const tx = useTx((receipt) => {
    // Read the new id from the AuctionCreated event and open the auction page.
    const c = auctionContract();
    for (const log of receipt?.logs ?? []) {
      const parsed = c.interface.parseLog(log);
      if (parsed?.name === "AuctionCreated") {
        location.hash = `#/auction/${parsed.args.id}`;
        return;
      }
    }
  });

  function demoPreset() {
    // FR-W12: short phases for a live demo
    setUri("시연용 가상 미술품 #1");
    setDescription("6조 발표 시연용 품목");
    setMinBid("0.01");
    setDeposit("0.001");
    setCommitMin("2");
    setRevealMin("2");
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setFormError(undefined);
    let min: bigint, dep: bigint;
    try {
      min = parseEther(minBid);
      dep = parseEther(deposit);
    } catch {
      return setFormError("금액은 숫자로 입력해 주세요. (예: 0.01)");
    }
    const c = Number(commitMin);
    const r = Number(revealMin);
    if (min <= 0n || dep <= 0n) return setFormError("최저 입찰가와 보증금은 0보다 커야 합니다.");
    if (![c, r].every((m) => Number.isInteger(m) && m >= 1 && m <= MAX_MINUTES))
      return setFormError(`기간은 1분 ~ ${MAX_MINUTES}분(30일) 사이의 정수로 입력해 주세요.`);

    // FR-A07: the description stays off-chain; only its hash is stored so changes can be detected.
    const hash = description.trim() ? keccak256(toUtf8Bytes(description.trim())) : ZeroHash;

    await tx.run("경매 생성", async () => {
      const signer = await wallet.getSigner();
      return auctionContract(signer).createAuction(uri.trim(), hash, min, dep, c * 60, r * 60);
    });
  }

  const canSend = !!wallet.account && !wallet.wrongNetwork && !tx.busy;

  return (
    <Card
      title="새 경매 만들기"
      actions={
        <button type="button" className="button secondary" onClick={demoPreset}>
          시연 모드 (2분 / 2분)
        </button>
      }
    >
      <form className="form" onSubmit={submit}>
        <Field label="품목 이름 또는 링크" hint="예: ipfs://… 또는 '가상 미술품 #1'">
          <input value={uri} onChange={(e) => setUri(e.target.value)} placeholder="가상 미술품 #1" required />
        </Field>
        <Field label="품목 설명 (선택)" hint="설명은 온체인에 저장되지 않고, 해시만 저장돼요. 나중에 설명이 바뀌었는지 확인할 수 있어요.">
          <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={2} />
        </Field>
        <div className="grid-2">
          <Field label="최저 입찰가 (ETH)">
            <input value={minBid} onChange={(e) => setMinBid(e.target.value)} inputMode="decimal" />
          </Field>
          <Field label="보증금 (ETH)" hint="모든 입찰자가 똑같이 냅니다. 공개하지 않으면 돌려받지 못해요.">
            <input value={deposit} onChange={(e) => setDeposit(e.target.value)} inputMode="decimal" />
          </Field>
          <Field label="입찰 접수 기간 (분)">
            <input value={commitMin} onChange={(e) => setCommitMin(e.target.value)} inputMode="numeric" />
          </Field>
          <Field label="입찰 공개 기간 (분)">
            <input value={revealMin} onChange={(e) => setRevealMin(e.target.value)} inputMode="numeric" />
          </Field>
        </div>
        {formError && <Notice kind="error">{formError}</Notice>}
        {!wallet.account && <Notice kind="warn">경매를 만들려면 먼저 지갑을 연결해 주세요.</Notice>}
        <button className="button" disabled={!canSend}>
          경매 만들기
        </button>
        <TxStatus state={tx.state} />
      </form>
    </Card>
  );
}
