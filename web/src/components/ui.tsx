import type { ReactNode } from "react";
import type { Phase } from "../lib/chain";
import type { TxState } from "../lib/hooks";
import { shortHash, txUrl, addressUrl, shortAddress } from "../lib/format";

const PHASE_LABEL: Record<Phase, string> = {
  COMMIT: "입찰 접수 중",
  REVEAL: "입찰 공개 중",
  ENDED: "확정 대기",
  CANCELLED: "취소됨",
  FINALIZED: "낙찰",
  FAILED: "유찰",
};

export function PhaseBadge({ phase }: { phase: Phase }) {
  return <span className={`badge badge-${phase.toLowerCase()}`}>{PHASE_LABEL[phase]}</span>;
}

export function Card({ title, children, actions }: { title?: ReactNode; children: ReactNode; actions?: ReactNode }) {
  return (
    <section className="card">
      {(title || actions) && (
        <header className="card-head">
          {title && <h2>{title}</h2>}
          {actions}
        </header>
      )}
      {children}
    </section>
  );
}

export function Notice({ kind = "info", children }: { kind?: "info" | "warn" | "error" | "ok"; children: ReactNode }) {
  return <div className={`notice notice-${kind}`}>{children}</div>;
}

export function Address({ value }: { value: string }) {
  const url = addressUrl(value);
  const text = <code title={value}>{shortAddress(value)}</code>;
  return url ? (
    <a href={url} target="_blank" rel="noreferrer">
      {text}
    </a>
  ) : (
    text
  );
}

export function TxHash({ hash }: { hash: string }) {
  const url = txUrl(hash);
  const text = <code title={hash}>{shortHash(hash)}</code>;
  return url ? (
    <a href={url} target="_blank" rel="noreferrer">
      {text} ↗
    </a>
  ) : (
    text
  );
}

/** Shows the life of a transaction: signing → sent → confirmed (FR-W07). */
export function TxStatus({ state }: { state: TxState }) {
  switch (state.stage) {
    case "idle":
      return null;
    case "signing":
      return <Notice>⏳ {state.label}: 지갑에서 서명을 기다리는 중…</Notice>;
    case "pending":
      return (
        <Notice>
          📤 {state.label}: 전송됨, 블록 포함을 기다리는 중… <TxHash hash={state.hash} />
        </Notice>
      );
    case "done":
      return (
        <Notice kind="ok">
          ✅ {state.label}: 완료 <TxHash hash={state.hash} />
        </Notice>
      );
    case "error":
      return (
        <Notice kind="error">
          ❌ {state.label}: {state.message}
        </Notice>
      );
  }
}

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
      {hint && <span className="field-hint">{hint}</span>}
    </label>
  );
}

export function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="row">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}
