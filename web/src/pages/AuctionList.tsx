/** W2 — all auctions, newest first, with phase badge and countdown. */
import { fetchAllAuctions, phaseOf, type AuctionView } from "../lib/chain";
import { useAsync, useNow } from "../lib/hooks";
import { eth, remaining } from "../lib/format";
import { Card, Notice, PhaseBadge } from "../components/ui";

function deadlineText(a: AuctionView, now: number): string {
  const phase = phaseOf(a, now);
  if (phase === "COMMIT") return `접수 마감까지 ${remaining(a.commitEnd - now)}`;
  if (phase === "REVEAL") return `공개 마감까지 ${remaining(a.revealEnd - now)}`;
  if (phase === "ENDED") return "누구나 확정할 수 있어요";
  return "";
}

export function AuctionList() {
  const now = useNow();
  const { data: auctions, error, loading } = useAsync(fetchAllAuctions, []);

  if (error) return <Notice kind="error">경매 목록을 불러오지 못했습니다: {error}</Notice>;
  if (loading && !auctions) return <p className="muted">불러오는 중…</p>;

  return (
    <Card
      title={`경매 목록 (${auctions?.length ?? 0})`}
      actions={
        <a className="button" href="#/create">
          + 새 경매
        </a>
      }
    >
      {auctions?.length === 0 && <p className="muted">아직 경매가 없어요. 첫 경매를 만들어 보세요.</p>}
      <ul className="auction-grid">
        {auctions?.map((a) => (
          <li key={a.id.toString()}>
            <a className="auction-card" href={`#/auction/${a.id}`}>
              <div className="auction-card-top">
                <strong>#{a.id.toString()}</strong>
                <PhaseBadge phase={phaseOf(a, now)} />
              </div>
              <div className="auction-title">{a.metadataURI || "(품목 정보 없음)"}</div>
              <div className="muted small">
                최저가 {eth(a.minBid)} · 보증금 {eth(a.deposit)} · 입찰 {a.bidCount}건
              </div>
              <div className="small">{deadlineText(a, now)}</div>
            </a>
          </li>
        ))}
      </ul>
    </Card>
  );
}
