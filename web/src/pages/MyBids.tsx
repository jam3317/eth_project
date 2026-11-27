/** W5 — bid secrets saved in this browser, with their on-chain status. Export / import / delete. */
import { useState } from "react";
import { formatEther } from "ethers";
import { fetchAuction, fetchBid, phaseOf } from "../lib/chain";
import { useAsync, useNow } from "../lib/hooks";
import { downloadJson, removeSecret, secretsForThisContract, type BidSecret } from "../lib/storage";
import { shortAddress, shortHash } from "../lib/format";
import { Card, Notice, PhaseBadge } from "../components/ui";
import { ImportSecret } from "../components/ImportSecret";

export function MyBids() {
  const now = useNow();
  const [version, setVersion] = useState(0);
  const secrets = secretsForThisContract();

  const status = useAsync(
    () =>
      Promise.all(
        secrets.map(async (s) => {
          const id = BigInt(s.auctionId);
          const [a, b] = await Promise.all([fetchAuction(id), fetchBid(id, s.bidder)]);
          return { a, b };
        }),
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [version, secrets.length],
  );

  function stateText(i: number): string {
    const row = status.data?.[i];
    if (!row) return "…";
    if (row.b.commitIndex === 0) return "접수 안 됨 (전송 실패 또는 다른 지갑)";
    if (!row.b.revealed) return phaseOf(row.a, now) === "COMMIT" ? "봉인됨 — 공개 기간을 기다리는 중" : "아직 공개 안 함";
    if (row.b.withdrawn) return "인출 완료";
    return "공개 완료";
  }

  function remove(s: BidSecret) {
    if (confirm("이 비밀값을 삭제할까요? 아직 공개하지 않은 입찰이라면 보증금을 잃을 수 있어요.")) {
      removeSecret(s);
      setVersion((v) => v + 1);
    }
  }

  return (
    <div className="stack">
      <Card
        title={`내 입찰 비밀값 (${secrets.length})`}
        actions={
          <button className="button secondary" disabled={secrets.length === 0} onClick={() => downloadJson("my-bids.json", secrets)}>
            전체 내보내기 (JSON)
          </button>
        }
      >
        <Notice kind="warn">
          비밀값은 이 브라우저에만 저장돼요. 브라우저 데이터를 지우거나 다른 컴퓨터를 쓰면 사라지니, 꼭 JSON으로 백업해 두세요.
        </Notice>
        {secrets.length === 0 ? (
          <p className="muted">저장된 입찰이 없어요.</p>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>경매</th>
                <th>지갑</th>
                <th>금액</th>
                <th>비밀값</th>
                <th>상태</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {secrets.map((s, i) => (
                <tr key={`${s.auctionId}-${s.bidder}`}>
                  <td>
                    <a href={`#/auction/${s.auctionId}`}>#{s.auctionId}</a>{" "}
                    {status.data?.[i] && <PhaseBadge phase={phaseOf(status.data[i].a, now)} />}
                  </td>
                  <td>
                    <code>{shortAddress(s.bidder)}</code>
                  </td>
                  <td>{formatEther(BigInt(s.amountWei))} ETH</td>
                  <td>
                    <code title={s.nonce}>{shortHash(s.nonce)}</code>
                  </td>
                  <td className="small">{stateText(i)}</td>
                  <td className="nowrap">
                    <button className="link" onClick={() => downloadJson(`bid-auction${s.auctionId}.json`, s)}>
                      내보내기
                    </button>{" "}
                    <button className="link danger" onClick={() => remove(s)}>
                      삭제
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      <Card title="가져오기">
        <ImportSecret onImported={() => setVersion((v) => v + 1)} />
      </Card>
    </div>
  );
}
