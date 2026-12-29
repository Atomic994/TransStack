import type { CSSProperties, ReactNode } from "react";
import { label as l } from "@/i18n/ui";

// Read only layout and text from the generated Word XML. Never insert document
// markup, external relationships or untrusted CSS into the application.
export default function WordPreview({ body }: { body: Element }) {
  const ns = body.namespaceURI;
  const property = (node: Element, name: string) =>
    node.getElementsByTagNameNS(ns, name)[0]?.getAttributeNS(ns, "val");
  function render(node: Element, key: number): ReactNode {
    const children = () => Array.from(node.children, render);
    switch (node.localName) {
      case "tbl": return <table key={key}><tbody>{children()}</tbody></table>;
      case "tr": return <tr key={key}>{children()}</tr>;
      case "tc": return <td key={key} colSpan={Number(property(node, "gridSpan")) || 1}>{children()}</td>;
      case "p": {
        const align = property(node, "jc");
        const style: CSSProperties = {};
        if (align === "left" || align === "right" || align === "center") style.textAlign = align;
        if (align === "both") style.textAlign = "justify";
        if (/^(Title|Heading)/i.test(property(node, "pStyle") ?? "")) {
          style.fontSize = "1.3em";
          style.fontWeight = 650;
        }
        return <p key={key} dir="auto" style={style}>{children()}</p>;
      }
      case "r": {
        const color = property(node, "color") ?? "";
        const size = Number(property(node, "sz")) / 2;
        const style: CSSProperties = {};
        if (/^[a-f0-9]{6}$/i.test(color)) style.color = "#" + color;
        if (size > 0 && size <= 160) style.fontSize = size + "pt";
        if (node.getElementsByTagNameNS(ns, "b").length) style.fontWeight = "bold";
        if (node.getElementsByTagNameNS(ns, "i").length) style.fontStyle = "italic";
        return <span key={key} style={style}>{children()}</span>;
      }
      case "br": case "cr": return <br key={key} />;
      case "tab": return "\t";
      case "t": return node.textContent;
      case "body": case "hyperlink": case "sdt": case "sdtContent": case "ins": case "smartTag":
      case "customXml": case "fldSimple": return children();
      default: return null;
    }
  }
  return <>
    <small>{l("预览展示正文和表格，图片、字体和分页请以 Word 为准。", "Body and table preview. Images, fonts and page breaks may differ in Word.")}</small>
    {render(body, 0)}
  </>;
}
