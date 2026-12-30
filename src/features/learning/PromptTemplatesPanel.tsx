import { Fragment, useEffect, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { isChineseUi, label } from "@/i18n/ui";
import { ChevronRight, Pencil, Plus } from "lucide-react";
import { HelpHint } from "@/components/common/HelpHint";
import SettingsEditor from "@/components/common/SettingsEditor";
import { useSession } from "@/features/auth/session";
import { humanError } from "@/lib/api";
import { personalRequest } from "@/lib/personalRequest";
import type { PublicModel } from "../../../shared/contracts";
import { builtinActions, builtinPrompt } from "../../../shared/learning";

type Row = Record<string, string | number | null>;
type Translate = (zh: string, en: string) => string;

function PromptTemplateEditor({ row, models, l, busy, onSave, onCancel }: {
  row: Row;
  models: PublicModel[];
  l: Translate;
  busy: boolean;
  onSave: (value: unknown) => void;
  onCancel: () => void;
}) {
  const [modelId, setModelId] = useState(String(row.model_id ?? ""));
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const values = Object.fromEntries(form);
    onSave({
      ...values,
      order: Number(values.order),
      modelId: values.modelId || null,
      pinned: form.has("pinned"),
    });
  }
  const editing = Boolean(row.id);
  return <SettingsEditor
    embedded
    titleId="prompt-template-editor-title"
    title={editing ? l("编辑提示词模板", "Edit prompt template") : l("新建提示词模板", "New prompt template")}
    description={editing
      ? l("调整模板的名称、输出格式和指令内容。", "Update the template name, output format and instructions.")
      : l("创建一套可复用的翻译指令与输出格式。", "Create reusable translation instructions and an output format.")}
    icon={editing ? Pencil : Plus}
    busy={busy}
    saveLabel={l("保存", "Save")}
    savingLabel={l("保存中…", "Saving…")}
    cancelLabel={l("取消", "Cancel")}
    onCancel={onCancel}
    onSubmit={submit}
  >
    <div className="settings-editor-grid prompt-template-editor-grid">
      <label>{l("名称", "Name")}<input name="name" maxLength={100} required defaultValue={String(row.name ?? "")} /></label>
      <label>{l("输出格式", "Output format")}<select name="format" defaultValue={String(row.format ?? "text")}>
        <option value="text">{l("文本", "Text")}</option>
        <option value="markdown">Markdown</option>
      </select></label>
      <div className="field-block settings-editor-wide">
        <div className="field-head">
          <label htmlFor="prompt-template-model">{l("模板模型（可选）", "Template model (optional)")}</label>
          <HelpHint
            label={l("查看模板模型说明", "About the template model")}
            summary={l("不固定时跟随翻译页当前模型。", "Not fixed follows the translation page model.")}>
            <p>{l("选择具体模型后，使用此模板时会固定到该模型；选择“不固定”则使用翻译页当前选中的模型。",
              "Choosing a specific model locks this template to that model. Not fixed uses whichever model is selected on the translation page.")}</p>
          </HelpHint>
        </div>
        <select id="prompt-template-model" name="modelId" value={modelId} onChange={event => setModelId(event.target.value)}>
          <option value="">{l("不固定（跟随翻译页当前模型）", "Not fixed (use current translation page model)")}</option>
          {models.map(model => <option key={model.id} value={model.id}>{model.displayName}</option>)}
        </select>
      </div>
      <label>{l("排序", "Order")}<input name="order" type="number" min={-10_000} max={10_000} defaultValue={Number(row.sort_order ?? 0)} /></label>
      <label className="check"><input name="pinned" type="checkbox" defaultChecked={!!row.pinned} />{l("置顶", "Pin template")}</label>
      <div className="field-block settings-editor-wide">
        <div className="field-head">
          <label htmlFor="prompt-template-content">{l("模板内容", "Template content")}</label>
          <HelpHint
            label={l("查看变量说明", "About template variables")}
            summary={<span>{l("可用变量", "Available variables")} <code>{"{{text}}, {{sourceLanguage}}, {{targetLanguage}}"}</code></span>}>
            <p>{l("发送给模型前，变量会替换为本次原文、源语言和目标语言。",
              "Before the prompt is sent to the model, these variables are replaced with the source text, source language and target language.")}</p>
          </HelpHint>
        </div>
        <textarea id="prompt-template-content" rows={5} required name="instruction" maxLength={4000}
          defaultValue={String(row.instruction ?? "")}
          placeholder={l("编写角色设定和任务指令，例如：你是一名专业编辑，请在保留原意的前提下修改 {{text}}。",
            "Write the role and instructions, for example: You are a professional editor. Revise {{text}} while preserving its meaning.")} />
      </div>
    </div>
  </SettingsEditor>;
}

export default function PromptTemplatesPanel({ models = [] }: { models?: PublicModel[] }) {
  const { i18n } = useTranslation();
  const { prefs, save } = useSession();
  const chinese = isChineseUi(i18n.language);
  const l: Translate = label;
  const [items, setItems] = useState<Row[]>([]);
  const [editing, setEditing] = useState<Row>();
  const [builtinsOpen, setBuiltinsOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(0);
  const [searchParams, setSearchParams] = useSearchParams();
  const templateModels = prefs.templateModels ?? {};

  useEffect(() => {
    if (searchParams.get("newAction") !== "1") return;
    setEditing({});
    const next = new URLSearchParams(searchParams);
    next.delete("newAction");
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

  useEffect(() => {
    const request = new AbortController();
    personalRequest<Row[]>("/actions?q=&offset=0", { signal: request.signal }).then(data => {
      if (!request.signal.aborted) setItems(data);
    }).catch(error => {
      if (!request.signal.aborted) setNotice(humanError(error, chinese));
    });
    return () => request.abort();
  }, [version, chinese]);

  async function perform(task: () => Promise<unknown>) {
    setBusy(true);
    setNotice("");
    try {
      await task();
      setVersion(value => value + 1);
    } catch (error) {
      setNotice(humanError(error, chinese));
    } finally {
      setBusy(false);
    }
  }

  async function bindTemplateModel(actionId: string, modelId: string) {
    setBusy(true);
    setNotice("");
    try {
      const next: Record<string, string | null> = {};
      for (const action of builtinActions) next[action.id] = action.id === actionId ? (modelId || null) : (templateModels[action.id] ?? null);
      await save({ templateModels: next });
    } catch (error) {
      setNotice(humanError(error, chinese));
    } finally {
      setBusy(false);
    }
  }

  const editingId = editing?.id ? String(editing.id) : undefined;
  const newOpen = Boolean(editing) && !editingId;

  return <section className="surface settings-card form-stack" aria-labelledby="prompt-templates-heading">
    <div className="heading-with-help">
      <h2 id="prompt-templates-heading">{l("提示词模板", "Prompt templates")}</h2>
      <HelpHint
        label={l("查看提示词模板说明", "About prompt templates")}
        summary={l("模板用于调整发送给模型的指令，并可选择固定模型。", "Templates customize the instructions sent to the model and can bind an optional model.")}>
        <p>{l("内置模板的提示词固定，但可以为每个内置模板单独指定模型；自定义模板可编辑提示词和输出格式。模板不会读写生词本或术语表；未指定模板模型时跟随翻译页当前模型。",
          "Built-in prompts are fixed, but each can use its own optional model. Custom templates can edit both prompt and output format. Templates never read or change vocabulary or glossary entries; without a bound model they follow the translation page model.")}</p>
      </HelpHint>
    </div>
    <button type="button" className="disclosure-button" aria-expanded={builtinsOpen} onClick={() => setBuiltinsOpen(value => !value)}>
      <ChevronRight className="directional" size={16} aria-hidden="true" />
      {builtinsOpen ? l("收起内置提示词模板", "Hide built-in prompt templates") : l("展开内置提示词模板", "Show built-in prompt templates")}
      <span className="muted">· {builtinActions.length}</span>
    </button>
    {builtinsOpen && <div className="form-stack">
      {builtinActions.map(item => {
        const name = l(item.zh, item.name);
        const bound = templateModels[item.id] ?? "";
        const fieldLabel = l("模板模型（可选）", "Template model (optional)");
        return <article className="surface admin-record prompt-template-record" key={item.id}>
          <div className="prompt-template-info">
            <div><strong>{name}</strong> <span className="muted">· {item.format === "markdown" ? "Markdown" : l("文本", "Text")}</span></div>
            <p className="muted prompt-template-prompt" dir="auto">{builtinPrompt(item.id)}</p>
          </div>
          <label className="template-model-field">
            <span>{fieldLabel}</span>
            <select aria-label={`${name} ${fieldLabel}`} value={bound} disabled={busy}
              onChange={event => void bindTemplateModel(item.id, event.target.value)}>
              <option value="">{l("不固定（跟随翻译页当前模型）", "Not fixed (use current translation page model)")}</option>
              {bound && !models.some(model => model.id === bound) &&
                <option value={bound}>{l("已绑定模型（当前不可用）", "Bound model (currently unavailable)")}</option>}
              {models.map(model => <option key={model.id} value={model.id}>{model.displayName}</option>)}
            </select>
          </label>
        </article>;
      })}
    </div>}
    <h3>{l("自定义提示词模板", "Custom prompt templates")}</h3>
    {!newOpen && <div className="control-row">
      <button className="primary" disabled={busy} onClick={() => setEditing({})}>{l("新建提示词模板", "New prompt template")}</button>
    </div>}
    {notice && <p className="notice" role="status">{notice}</p>}
    {newOpen && editing && <PromptTemplateEditor key="new" row={editing} models={models} l={l} busy={busy}
      onCancel={() => setEditing(undefined)}
      onSave={value => void perform(async () => {
        await personalRequest("/actions" + (editing.id ? "/" + editing.id : ""), {
          method: editing.id ? "PATCH" : "POST", body: value,
        });
        setEditing(undefined);
      })} />}
    {!editing && !items.length && <p className="muted">{l("暂无自定义提示词模板。", "No custom prompt templates yet.")}</p>}
    {items.map(item => {
      const selected = editingId === String(item.id);
      return <Fragment key={String(item.id)}>
        <article className={selected ? "surface admin-record is-editing" : "surface admin-record"}>
          <div><strong dir="auto">{item.name}</strong>
            <p className="muted">{String(item.format ?? "text")}{item.pinned ? " · " + l("置顶", "Pinned") : ""}</p></div>
          <div className="control-row record-actions">
            <button aria-expanded={selected} onClick={() => setEditing(selected ? undefined : item)}>{l("编辑", "Edit")}</button>
            <button className="danger" disabled={busy} onClick={() => {
              if (window.confirm(l("删除此提示词模板？", "Delete this prompt template?"))) {
                void perform(async () => {
                  await personalRequest("/actions/" + item.id, { method: "DELETE" });
                  if (selected) setEditing(undefined);
                });
              }
            }}>{l("删除", "Delete")}</button>
          </div>
        </article>
        {selected && editing && <PromptTemplateEditor key={String(item.id)} row={editing} models={models} l={l} busy={busy}
          onCancel={() => setEditing(undefined)}
          onSave={value => void perform(async () => {
            await personalRequest("/actions/" + item.id, { method: "PATCH", body: value });
            setEditing(undefined);
          })} />}
      </Fragment>;
    })}
  </section>;
}
