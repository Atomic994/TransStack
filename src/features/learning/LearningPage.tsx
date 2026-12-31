import { lazy, Suspense, useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { isChineseUi, label } from "@/i18n/ui";
import { LANGUAGES } from "@/constants/languages";
import { humanError } from "@/lib/api";
import { personalRequest } from "@/lib/personalRequest";
import { localEdition } from "@/deployment";
const MemoryStory = lazy(() => import("./MemoryStory"));

const pageSize = 30;

type Section = "vocabulary" | "glossary";
type Row = Record<string, string | number | null>;
type Language = (zh: string, en: string) => string;

function LanguageField({ name, label, value }: { name: string; label: string; value: string }) {
  const { t } = useTranslation();
  return <label>{label}<select name={name} defaultValue={value}>
    {LANGUAGES.map(item => <option key={item.code} value={item.code}>{t(item.i18nKey, { defaultValue: item.nativeName })}</option>)}
  </select></label>;
}
function Editor({ section, row, l, busy, onSave, onCancel }: {
  section: Section; row: Row; l: Language; busy: boolean; onSave: (value: unknown) => void; onCancel: () => void;
}) {
  const source = String(row.source_lang ?? "en");
  const target = String(row.target_lang ?? row.meaning_lang ?? "zh-CN");
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const values = Object.fromEntries(form);
    if (section === "glossary") onSave({ ...values, caseSensitive: form.has("caseSensitive") });
    else onSave(values);
  }
  return <form className="surface settings-card admin-form" onSubmit={submit}>
    <LanguageField name="sourceLanguage" label={l("源语言", "Source language")} value={source} />
    <LanguageField name={section === "vocabulary" ? "meaningLanguage" : "targetLanguage"} label={l("目标语言", "Target language")} value={target} />
    {section === "vocabulary" ? <>
      <label>{l("词条", "Word or phrase")}<input name="word" required maxLength={120} defaultValue={String(row.word ?? "")} /></label>
      <label>{l("音标", "Pronunciation")}<input name="phonetic" maxLength={180} defaultValue={String(row.phonetic ?? "")} /></label>
      <label>{l("释义", "Definition")}<textarea name="definition" rows={4} required maxLength={4000} defaultValue={String(row.definition ?? "")} /></label>
      <label>{l("例句", "Examples")}<textarea name="examples" rows={2} maxLength={2000} defaultValue={String(row.examples ?? "")} /></label>
      <label>{l("原句", "Context")}<textarea name="context" rows={2} maxLength={2000} defaultValue={String(row.context ?? "")} /></label>
    </> : <>
      <label>{l("原术语", "Source term")}<input name="sourceTerm" required maxLength={200} defaultValue={String(row.source_term ?? "")} /></label>
      <label>{l("指定译法", "Preferred translation")}<input name="targetTerm" required maxLength={200} defaultValue={String(row.target_term ?? "")} /></label>
      <label className="check"><input name="caseSensitive" type="checkbox" defaultChecked={!!row.case_sensitive} />{l("区分大小写", "Case sensitive")}</label>
    </>}
    <button className="primary" disabled={busy}>{l("保存", "Save")}</button><button type="button" disabled={busy} onClick={onCancel}>{l("取消", "Cancel")}</button>
  </form>;
}

export default function LearningPage({ section }: { section: Section }) {
  const { i18n } = useTranslation();
  const chinese = isChineseUi(i18n.language);
  const l: Language = label;
  const [result, setResult] = useState<{ key: string; rows: Row[] }>();
  const [listError, setListError] = useState<{ key: string; message: string }>();
  const [editing, setEditing] = useState<Row>();
  const [review, setReview] = useState<Row>();
  const [revealed, setRevealed] = useState(false);
  const [q, setQuery] = useState("");
  const [offset, setOffset] = useState(0);
  const [version, setVersion] = useState(0);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [storySelection, setStorySelection] = useState<Record<string, { word: string; language: string }>>({});
  const path = "/" + section;
  const title = { vocabulary: l("生词本", "Vocabulary"), glossary: l("术语表", "Glossary") }[section];
  const query = q.trim();
  const listKey = JSON.stringify([path, query, offset, version]);
  const rows = result?.key === listKey ? result.rows : [];
  const items = rows.slice(0, pageSize);
  const failure = listError?.key === listKey ? listError.message : "";
  const loading = !failure && result?.key !== listKey;

  useEffect(() => {
    const request = new AbortController();
    const params = new URLSearchParams({ q: query, offset: String(offset), limit: String(pageSize + 1) });
    const load = () => {
      void personalRequest<Row[]>(path + "?" + params, { signal: request.signal }).then(data => {
        if (request.signal.aborted) return;
        if (!data.length && offset > 0) {
          setOffset(previous => Math.max(0, previous - pageSize));
          return;
        }
        setListError(undefined);
        setResult({ key: listKey, rows: data });
      }).catch(error => {
        if (!request.signal.aborted) setListError({ key: listKey, message: humanError(error, chinese) });
      });
    };
    const timer = window.setTimeout(load, query && offset === 0 ? 150 : 0);
    return () => { window.clearTimeout(timer); request.abort(); };
  }, [path, query, offset, listKey, chinese]);
  async function perform(task: () => Promise<unknown>, reload = true) {
    if (busy) return;
    setBusy(true); setNotice("");
    try { await task(); if (reload) setVersion(value => value + 1); }
    catch (error) { setNotice(humanError(error, chinese)); }
    finally { setBusy(false); }
  }
  return <section className="page-stack">
    <div className="control-row"><Link to="/vocabulary">{l("生词本", "Vocabulary")}</Link><Link to="/glossary">{l("术语表", "Glossary")}</Link></div>
    <h1>{title}</h1>
    <div className="control-row">
      <button className="primary" disabled={busy} onClick={() => setEditing({})}>{l("新建", "New")}</button>
      {section === "vocabulary" && <>
        <input type="search" aria-label={l("搜索生词", "Search vocabulary")} placeholder={l("搜索生词", "Search vocabulary")} value={q}
          onChange={event => { setQuery(event.target.value); setOffset(0); }} />
        <button disabled={busy} onClick={() => void perform(async () => {
          const item = await personalRequest<Row | null>(path + "/random");
          setReview(item ?? undefined); setRevealed(false);
          if (!item) setNotice(l("暂无生词", "No words to review"));
        }, false)}>{l("随机复习", "Random review")}</button>
      </>}
      {localEdition ? <Link className="button-link" to="/settings?section=data">{l("导入或导出 JSON", "Import or export JSON")}</Link>
        : <a className="button-link" href={"/api" + path + "/export"} download>{l("导出 CSV", "Export CSV")}</a>}
      {!localEdition && section === "glossary" && <label>{l("导入 CSV", "Import CSV")}<input type="file" accept=".csv,text/csv" disabled={busy} onChange={event => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = "";
        if (!file || !window.confirm(l("导入最多 100 条术语，并覆盖同语言对的匹配项？", "Import up to 100 terms and update matching language pairs?"))) return;
        void perform(async () => {
          if (file.size > 35_000) { setNotice(l("CSV 文件过大", "CSV file is too large")); return; }
          const result = await personalRequest<{ imported: number }>(path + "/import", { method: "POST", body: { csv: await file.text() } });
          setNotice(l("已导入", "Imported") + " " + result.imported);
        });
      }} /></label>}
    </div>
    {failure && <p role="alert">{failure} <button onClick={() => setVersion(value => value + 1)}>{l("重试", "Retry")}</button></p>}
    {notice && <p className="notice" role="status">{notice}</p>}
    {section === "vocabulary" && Object.keys(storySelection).length > 0 && <Suspense>
      <MemoryStory key={Object.keys(storySelection).sort().join(",")} words={Object.values(storySelection)} />
      <button type="button" className="self-start" onClick={() => setStorySelection({})}>{l("清空文章选词", "Clear story selection")}</button>
    </Suspense>}
    {review && <article className="surface settings-card page-stack"><h2>{review.word}</h2>
      {revealed ? <><p>{review.definition}</p><button onClick={() => setReview(undefined)}>{l("结束", "Close")}</button></>
        : <button disabled={busy} onClick={() => void perform(async () => {
          await personalRequest(path + "/" + review.id + "/review", { method: "POST" }); setRevealed(true);
        })}>{l("查看释义", "Reveal definition")}</button>}
    </article>}
    {editing && <Editor key={String(editing.id ?? "new")} section={section} busy={busy} row={editing} l={l}
      onCancel={() => setEditing(undefined)} onSave={value => void perform(async () => {
        await personalRequest(path + (editing.id ? "/" + editing.id : ""), { method: editing.id ? "PATCH" : "POST", body: value });
        setEditing(undefined);
      })} />}
    {items.map(item => <article className="surface admin-record" key={String(item.id)}>
      <div><strong dir="auto">{item.name ?? item.word ?? item.source_term}</strong>
        <p className="muted" dir="auto">{[item.target_term ?? item.definition ?? item.format, item.phonetic,
          item.source_lang && (item.source_lang + " → " + (item.target_lang ?? item.meaning_lang)),
          section === "vocabulary" ? l("复习次数", "Reviews") + " " + item.review_count : ""].filter(Boolean).join(" · ")}</p></div>
      <div className="control-row">
        {section === "vocabulary" && <label className="check"><input type="checkbox" checked={!!storySelection[String(item.id)]}
          disabled={!storySelection[String(item.id)] && Object.keys(storySelection).length >= 12} onChange={event => {
            const checked = event.currentTarget.checked;
            setStorySelection(selection => {
              const next = { ...selection };
              const id = String(item.id);
              if (checked) next[id] = { word: String(item.word), language: String(item.source_lang) };
              else delete next[id];
              return next;
            });
          }} />{l("用于记忆文章", "Use in story")}</label>}
        <button disabled={busy} onClick={() => setEditing(item)}>{l("编辑", "Edit")}</button>
        <button disabled={busy} onClick={() => {
          if (window.confirm(l("删除此条目？", "Delete this entry?"))) void perform(async () => {
            await personalRequest(path + "/" + item.id, { method: "DELETE" });
            if (editing?.id === item.id) setEditing(undefined);
            if (review?.id === item.id) setReview(undefined);
            setStorySelection(selection => {
              const next = { ...selection };
              delete next[String(item.id)];
              return next;
            });
          });
        }}>{l("删除", "Delete")}</button></div>
    </article>)}
    <div className="control-row">
      <button disabled={loading || busy || !offset} onClick={() => setOffset(value => Math.max(0, value - pageSize))}>{l("上一页", "Previous")}</button>
      <button disabled={loading || busy || rows.length <= pageSize} onClick={() => setOffset(value => value + pageSize)}>{l("下一页", "Next")}</button>
    </div>
  </section>;
}
