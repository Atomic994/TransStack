import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { label as l } from "@/i18n/ui";
import { downloadFile } from "./catalog";

export type Preview = {
  file: Blob;
  content?: ReactNode;
  images?: Blob[];
};

type Options = {
  name: string;
  children: ReactNode;
  disabled?: boolean;
} & ({ prepare: () => Promise<Preview>; print?: never } | { print: ReactNode; prepare?: never });

export function PreviewButton(props: Options) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" disabled={props.disabled} onClick={() => setOpen(true)}>{props.children}</button>
    {open && createPortal(<PreviewDialog options={props} dismiss={() => setOpen(false)} />, document.body)}
  </>;
}

export function TextPreview({ name, text, children, disabled }: {
  name: string; text: string | (() => string); children: ReactNode; disabled?: boolean;
}) {
  return <PreviewButton name={name} disabled={disabled} prepare={async () => {
    const value = typeof text === "function" ? text() : text;
    return {
      file: new Blob([value], { type: name.endsWith(".md") ? "text/markdown;charset=utf-8" : "text/plain;charset=utf-8" }),
      content: <pre dir="auto">{value}</pre>,
    };
  }}>{children}</PreviewButton>;
}

function PreviewDialog({ options, dismiss }: { options: Options; dismiss: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [snapshot] = useState(options);
  const [result, setResult] = useState<Preview>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [page, setPage] = useState(0);
  const [shown, setShown] = useState(-1);
  const image = result?.images?.[page];
  const count = result?.images?.length ?? 0;
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);

  useEffect(() => {
    let active = true;
    if (snapshot.prepare) {
      const prepare = snapshot.prepare;
      void Promise.resolve().then(() => active ? prepare() : undefined).then(value => {
        if (!active) return;
        if (!value?.file.size || (!value.content && !value.images?.length)) {
          setFailed(true);
          return;
        }
        setPage(current => Math.min(current, (value.images?.length || 1) - 1));
        setResult(value);
      }).catch(() => { if (active) setFailed(true); });
    }
    return () => { active = false; };
  }, [snapshot, attempt]);

  function retry() {
    setResult(undefined);
    setShown(-1);
    setFailed(false);
    setAttempt(current => current + 1);
  }

  useEffect(() => {
    if (!image) return;
    let active = true;
    void Promise.resolve().then(() => createImageBitmap(image)).then(bitmap => {
      try {
        if (!active) return;
        const target = canvas.current!;
        target.width = bitmap.width;
        target.height = bitmap.height;
        target.getContext("2d")!.drawImage(bitmap, 0, 0);
        target.parentElement!.scrollTop = 0;
        setShown(page);
      } finally { bitmap.close(); }
    }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [image, page]);

  const ready = !failed && (snapshot.print || (image ? shown === page : result?.content));
  function confirm() {
    if (!ready || !dialog.current?.open) return;
    dialog.current.close();
    if (result) downloadFile(result.file, snapshot.name);
    else window.print();
    dismiss();
  }
  return <dialog className="export-preview" ref={dialog} aria-label={l("下载预览", "Download preview")}
    onCancel={event => { event.preventDefault(); dismiss(); }}>
    <header><strong>{l("预览", "Preview")}</strong><span dir="auto">{snapshot.name}</span></header>
    <div className="preview-scroll">
      {failed ? <>
        <p role="alert">{l("预览生成失败。译文已保留，可以重新生成预览。", "Preview failed. Your translation is still here. Try generating the preview again.")}</p>
        <button type="button" onClick={retry}>{l("重新生成", "Regenerate preview")}</button>
      </> : <>
        {!ready && <p role="status">{l("正在生成预览…", "Preparing preview…")}</p>}
        {image ? <canvas hidden={shown !== page} ref={canvas} /> :
          (snapshot.print || result?.content) && <div className="preview-paper">{snapshot.print ?? result?.content}</div>}
      </>}
    </div>
    <footer>
      {!failed && count > 1 && <div>
        <button type="button" disabled={!page} onClick={() => setPage(page - 1)}>{l("上一页", "Previous")}</button>
        <span>{page + 1} / {count}</span>
        <button type="button" disabled={page + 1 >= count} onClick={() => setPage(page + 1)}>{l("下一页", "Next")}</button>
      </div>}
      <button type="button" onClick={dismiss}>{l("返回", "Back")}</button>
      <button className="primary" type="button" disabled={!ready} onClick={confirm}>
        {snapshot.print ? l("确认打印", "Confirm print") : l("确认下载", "Confirm download")}
      </button>
    </footer>
  </dialog>;
}
