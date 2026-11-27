/**
 * App shell: header with wallet button (W1), network warning (FR-W02), and a tiny hash router.
 * Hash routes (#/auction/1) work on any static host without server configuration.
 */
import { useEffect, useState } from "react";
import { formatEther } from "ethers";
import { useWallet } from "./lib/wallet";
import { contractExists } from "./lib/chain";
import { friendlyError } from "./lib/errors";
import { shortAddress } from "./lib/format";
import { CONFIG } from "./config";
import { Notice } from "./components/ui";
import { AuctionList } from "./pages/AuctionList";
import { CreateAuction } from "./pages/CreateAuction";
import { AuctionDetail } from "./pages/AuctionDetail";
import { MyBids } from "./pages/MyBids";
import { Verifier } from "./pages/Verifier";

function useRoute() {
  const [hash, setHash] = useState(() => location.hash);
  useEffect(() => {
    const on = () => setHash(location.hash);
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return hash.replace(/^#/, "") || "/";
}

function Page({ route }: { route: string }) {
  let m: RegExpMatchArray | null;
  if (route === "/" || route === "") return <AuctionList />;
  if (route === "/create") return <CreateAuction />;
  if (route === "/my") return <MyBids />;
  if ((m = route.match(/^\/auction\/(\d+)$/))) return <AuctionDetail key={m[1]} id={BigInt(m[1])} />;
  if ((m = route.match(/^\/verify\/(\d+)$/))) return <Verifier key={m[1]} id={BigInt(m[1])} />;
  return <Notice kind="error">페이지를 찾을 수 없어요.</Notice>;
}

function WalletButton() {
  const w = useWallet();
  const [error, setError] = useState<string>();
  if (!w.hasWallet)
    return (
      <a className="button secondary" href="https://metamask.io/download/" target="_blank" rel="noreferrer">
        MetaMask 설치
      </a>
    );
  if (!w.account)
    return (
      <span className="wallet">
        <button className="button" onClick={() => w.connect().catch((e) => setError(friendlyError(e)))}>
          지갑 연결
        </button>
        {error && <span className="small error-text">{error}</span>}
      </span>
    );
  return (
    <span className="wallet">
      <code>{shortAddress(w.account)}</code>
      {w.balance !== undefined && <span className="muted small">{Number(formatEther(w.balance)).toFixed(4)} ETH</span>}
    </span>
  );
}

export function App() {
  const route = useRoute();
  const w = useWallet();
  const [deployed, setDeployed] = useState<boolean | "error">();

  useEffect(() => {
    contractExists()
      .then(setDeployed)
      .catch(() => setDeployed("error"));
  }, []);

  const nav = [
    ["/", "경매 목록"],
    ["/create", "경매 만들기"],
    ["/my", "내 입찰"],
  ];

  return (
    <>
      <header className="topbar">
        <a className="brand" href="#/">
          🔒 봉인 입찰 경매
        </a>
        <nav>
          {nav.map(([path, label]) => (
            <a key={path} href={`#${path}`} className={route === path ? "active" : ""}>
              {label}
            </a>
          ))}
        </nav>
        <WalletButton />
      </header>

      {w.wrongNetwork && (
        <div className="banner">
          지갑이 다른 네트워크에 연결되어 있어요. 이 서비스는 <b>{CONFIG.chainName}</b>에서 동작합니다.{" "}
          <button className="button small" onClick={() => w.switchNetwork().catch(() => {})}>
            {CONFIG.chainName}(으)로 전환
          </button>
        </div>
      )}
      {deployed === false && (
        <div className="banner">
          {CONFIG.chainName}의 {shortAddress(CONFIG.auctionAddress)} 주소에 컨트랙트가 없어요. 배포했는지, 설정(VITE_AUCTION_ADDRESS)이 맞는지
          확인해 주세요.
        </div>
      )}
      {deployed === "error" && <div className="banner">블록체인 노드({CONFIG.rpcUrl})에 연결할 수 없어요.</div>}

      <main className="container">
        <Page route={route} />
      </main>

      <footer className="footer muted small">
        {CONFIG.chainName} · 컨트랙트 <code>{CONFIG.auctionAddress}</code> · 서버 없이 블록체인 데이터만으로 동작합니다.
      </footer>
    </>
  );
}
