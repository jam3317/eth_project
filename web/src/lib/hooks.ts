import { useCallback, useEffect, useRef, useState } from "react";
import type { ContractTransactionResponse, ContractTransactionReceipt } from "ethers";
import { fetchChainTime } from "./chain";
import { friendlyError } from "./errors";

/**
 * Current time in seconds, ticking every second.
 * On a local chain that was fast-forwarded, the chain clock is ahead of the wall clock,
 * so we follow the chain whenever it is ahead (phases are judged by block time, FR-W09).
 */
export function useNow(): number {
  const offset = useRef(0);
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));

  useEffect(() => {
    let alive = true;
    const sync = () =>
      fetchChainTime()
        .then((t) => {
          if (alive) offset.current = Math.max(0, t - Math.floor(Date.now() / 1000));
        })
        .catch(() => {});
    sync();
    const syncTimer = setInterval(sync, 15_000);
    const tickTimer = setInterval(() => setNow(Math.floor(Date.now() / 1000) + offset.current), 1000);
    return () => {
      alive = false;
      clearInterval(syncTimer);
      clearInterval(tickTimer);
    };
  }, []);

  return now;
}

/** Load async data with loading/error state and a reload() function. */
export function useAsync<T>(load: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(true);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    load()
      .then((d) => {
        if (!alive) return;
        setData(d);
        setError(undefined);
      })
      .catch((e) => alive && setError(friendlyError(e)))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, version]);

  const reload = useCallback(() => setVersion((v) => v + 1), []);
  return { data, error, loading, reload };
}

export type TxState =
  | { stage: "idle" }
  | { stage: "signing"; label: string }
  | { stage: "pending"; label: string; hash: string }
  | { stage: "done"; label: string; hash: string }
  | { stage: "error"; label: string; message: string };

/**
 * Runs one transaction and tracks it: waiting for signature → sent → confirmed (FR-W07).
 */
export function useTx(onDone?: (receipt: ContractTransactionReceipt | null) => void) {
  const [state, setState] = useState<TxState>({ stage: "idle" });

  const run = useCallback(
    async (label: string, send: () => Promise<ContractTransactionResponse>) => {
      setState({ stage: "signing", label });
      try {
        const tx = await send();
        setState({ stage: "pending", label, hash: tx.hash });
        const receipt = await tx.wait();
        setState({ stage: "done", label, hash: tx.hash });
        onDone?.(receipt);
        return receipt;
      } catch (err) {
        setState({ stage: "error", label, message: friendlyError(err) });
        return null;
      }
    },
    [onDone],
  );

  const busy = state.stage === "signing" || state.stage === "pending";
  return { state, run, busy, reset: () => setState({ stage: "idle" }) };
}
