import { useId, useState, type InputHTMLAttributes } from "react";
import { label } from "@/i18n/ui";

export default function OcrKeyField({ title, stored, configured, ...props }: InputHTMLAttributes<HTMLInputElement> & {
  title: string; stored?: string; configured?: boolean;
}) {
  const [visible, setVisible] = useState(false);
  const id = useId();
  const saved = stored && !props.value;
  const canReveal = !configured || !!stored;
  return <div className="field-block">
    <label htmlFor={id}>{title}</label>
    <div className="ocr-key-row">
      <input {...props} id={id} type={visible ? "text" : "password"} spellCheck={false} autoCapitalize="none"
        placeholder={saved || configured ? "********" : props.placeholder}
        value={visible && saved ? stored : props.value}
        onFocus={event => { if (visible && saved) event.currentTarget.select(); }} />
      <button type="button" disabled={props.disabled} aria-controls={id} aria-pressed={visible}
        onClick={() => setVisible(value => !value)}>
        {visible ? label("隐藏", "Hide") : canReveal ? label("显示", "Show") : label("显示新密钥", "Show new key")}
      </button>
    </div>
  </div>;
}
