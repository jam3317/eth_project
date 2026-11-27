/**
 * MetaMask connection (W1). Shares account, network and a signer with every screen.
 * Without a wallet the app still works read-only (FR-W01).
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { BrowserProvider, type Eip1193Provider, type JsonRpcSigner } from "ethers";
import { CONFIG } from "../config";

interface EthereumProvider extends Eip1193Provider {
  on?: (event: string, handler: (...args: unknown[]) => void) => void;
  removeListener?: (event: string, handler: (...args: unknown[]) => void) => void;
}

declare global {
  interface Window {
    ethereum?: EthereumProvider;
  }
}

interface WalletState {
  hasWallet: boolean;
  account?: string;
  chainId?: number;
  wrongNetwork: boolean;
  balance?: bigint;
  connect: () => Promise<void>;
  switchNetwork: () => Promise<void>;
  getSigner: () => Promise<JsonRpcSigner>;
  refreshBalance: () => void;
}

const WalletContext = createContext<WalletState | null>(null);

export function WalletProvider({ children }: { children: ReactNode }) {
  const eth = typeof window !== "undefined" ? window.ethereum : undefined;
  const [account, setAccount] = useState<string>();
  const [chainId, setChainId] = useState<number>();
  const [balance, setBalance] = useState<bigint>();
  const [tick, setTick] = useState(0);

  const provider = useMemo(() => (eth ? new BrowserProvider(eth, "any") : undefined), [eth]);

  // Pick up an existing connection and listen for account / network changes.
  useEffect(() => {
    if (!eth) return;
    const onAccounts = (accs: unknown) => setAccount((accs as string[])[0]);
    const onChain = (id: unknown) => setChainId(Number(id as string));
    eth.request({ method: "eth_accounts" }).then(onAccounts).catch(() => {});
    eth.request({ method: "eth_chainId" }).then(onChain).catch(() => {});
    eth.on?.("accountsChanged", onAccounts);
    eth.on?.("chainChanged", onChain);
    return () => {
      eth.removeListener?.("accountsChanged", onAccounts);
      eth.removeListener?.("chainChanged", onChain);
    };
  }, [eth]);

  useEffect(() => {
    if (!provider || !account) return setBalance(undefined);
    provider.getBalance(account).then(setBalance).catch(() => setBalance(undefined));
  }, [provider, account, chainId, tick]);

  const connect = useCallback(async () => {
    if (!eth) throw new Error("MetaMask가 설치되어 있지 않습니다.");
    const accs = (await eth.request({ method: "eth_requestAccounts" })) as string[];
    setAccount(accs[0]);
    setChainId(Number(await eth.request({ method: "eth_chainId" })));
  }, [eth]);

  const switchNetwork = useCallback(async () => {
    if (!eth) return;
    const hexId = "0x" + CONFIG.chainId.toString(16);
    try {
      await eth.request({ method: "wallet_switchEthereumChain", params: [{ chainId: hexId }] });
    } catch (err) {
      // 4902 = the wallet does not know this chain yet → add it (useful for the local Hardhat chain)
      if ((err as { code?: number }).code !== 4902) throw err;
      await eth.request({
        method: "wallet_addEthereumChain",
        params: [
          {
            chainId: hexId,
            chainName: CONFIG.chainName,
            rpcUrls: [CONFIG.rpcUrl],
            nativeCurrency: { name: CONFIG.currency, symbol: "ETH", decimals: 18 },
            blockExplorerUrls: CONFIG.explorer ? [CONFIG.explorer] : undefined,
          },
        ],
      });
    }
  }, [eth]);

  const getSigner = useCallback(async () => {
    if (!provider) throw new Error("MetaMask가 설치되어 있지 않습니다.");
    if (chainId !== CONFIG.chainId) throw new Error(`지갑 네트워크를 ${CONFIG.chainName}(으)로 바꿔 주세요.`);
    return provider.getSigner(account);
  }, [provider, account, chainId]);

  const value: WalletState = {
    hasWallet: !!eth,
    account,
    chainId,
    wrongNetwork: !!account && chainId !== undefined && chainId !== CONFIG.chainId,
    balance,
    connect,
    switchNetwork,
    getSigner,
    refreshBalance: () => setTick((t) => t + 1),
  };

  return <WalletContext.Provider value={value}>{children}</WalletContext.Provider>;
}

export function useWallet(): WalletState {
  const ctx = useContext(WalletContext);
  if (!ctx) throw new Error("useWallet must be used inside <WalletProvider>");
  return ctx;
}
