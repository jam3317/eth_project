/** Import bid secrets from a JSON file or pasted text (FR-W05). */
import { useState } from "react";
import { importSecrets } from "../lib/storage";
import { Notice } from "./ui";

export function ImportSecret({ onImported }: { onImported: () => void }) {
  const [text, setText] = useState("");
  const [msg, setMsg] = useState<{ kind: "ok" | "error"; text: string }>();

  function doImport(json: string) {
    try {
      const n = importSecrets(json);
      setMsg({ kind: "ok", text: `${n}개의 입찰 비밀값을 가져왔어요.` });
      setText("");
      onImported();
    } catch (e) {
      setMsg({ kind: "error", text: e instanceof SyntaxError ? "JSON 형식이 올바르지 않습니다." : (e as Error).message });
    }
  }

  return (
    <div className="import-box">
      <label className="button secondary file-button">
        JSON 파일 불러오기
        <input
          type="file"
          accept="application/json,.json"
          hidden
          onChange={async (e) => {
            const file = e.target.files?.[0];
            if (file) doImport(await file.text());
            e.target.value = "";
          }}
        />
      </label>
      <textarea
        rows={3}
        placeholder='또는 저장해 둔 JSON을 붙여넣기: {"auctionId":"1","amountWei":"…","nonce":"0x…", …}'
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <button type="button" className="button secondary" disabled={!text.trim()} onClick={() => doImport(text)}>
        붙여넣은 값 가져오기
      </button>
      {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}
    </div>
  );
}
