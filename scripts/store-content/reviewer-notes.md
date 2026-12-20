# Reviewer Test Notes — TransStack Web Translator {{VERSION}}

Complete every bracketed field with an **isolated HTTPS review instance** before submission. Use synthetic content and a review-only account and database. Do not provide production credentials, production domains, or real user data.

## Review environment

- Extension package version: `{{VERSION}}`
- Review instance origin: `[ISOLATED HTTPS REVIEW ORIGIN]`
- Review account: `[REVIEW USERNAME]` / `[REVIEW PASSWORD]`
- Synthetic article page: `[SYNTHETIC ARTICLE URL]`
- Synthetic platform pages (X/GitHub/Reddit/Discord-shaped DOM): `[SYNTHETIC PLATFORM TEST PAGE URLS]`
- Synthetic caption page with displayed cues: `[SYNTHETIC CAPTION PAGE URL]`
- Optional synthetic PDF page: `[SYNTHETIC PDF WORKBENCH URL]` (opened from the paired server’s `/document` page)
- Minimum browsers: desktop Chrome 116+, Microsoft Edge 116+, Firefox 140+

The extension requires the **TransStack Server** edition (Docker + SQLite or Cloudflare Workers + D1). The Local personal edition cannot pair devices or enable extension translation.

## How to test

1. Load the submitted package. On a fresh install, the extension opens its bundled Getting started page in a new tab. It explains that article, selection, and PDF features require a paired server.
2. On that page, click **Preview bilingual reading**. This is an offline example bundled in the extension: it makes no network request and uses no quota. Switch between Original, Bilingual, and Translation, then click **Try a lookup · volunteer**.
3. Open the extension settings (toolbar popup → Current page → Extension settings). Enter `[ISOLATED HTTPS REVIEW ORIGIN]` in **TransStack site origin**, click **Save origin and allow access**, and allow host access. Click **Test connection** to verify the instance.
4. Click **Open TransStack to approve**. Sign in to the review instance with the review account, verify the account and pairing code, and approve the device. Return to extension settings and click **Finish pairing**.
5. Open `[SYNTHETIC ARTICLE URL]`. Open the toolbar popup and select **Current page**. No translation request is made merely by opening the page or selecting text. Click **Enable selection button** to show the per-tab selection toolbar.
6. Return to **Input translation**, enter `A good translation keeps the meaning of the original.` and press **Translate** (or Ctrl/⌘ + Enter). The extension sends only after this explicit action. Stop, copy, and clear are available.
7. Select a short synthetic phrase on the article and choose **Look up** from the enabled toolbar or the context menu. The lookup panel shows the result. The surrounding-sentence option is off by default; only ticking it and choosing **Look up with sentence** sends that sentence. Saving to vocabulary requires a further click and confirmation.
8. Select **Translate article** in the popup (or use the assigned shortcut). Scroll the synthetic article: eligible paragraphs near the viewport are sent in batches and translations appear beneath their original paragraphs. Try Original only, Bilingual, Translation only, Stop, Continue, Retry failed paragraphs, and Restore original.
9. Hold Ctrl/⌘ and click a synthetic paragraph, or use the paragraph context-menu command. Confirm that plain hover does not translate, normal links remain clickable, and Ctrl/⌘+F and Ctrl/⌘+C still work.
10. Open a synthetic platform page and start **Translate current view** from the popup. The extension shows the item and character count before sending. Verify original, bilingual, translated, copy, retranslate, stop, restore and undo controls. Hidden text, forms, code and direct-message areas must not appear in requests.
11. On the synthetic article, open the popup and choose **New rule on this page…**. Pick a region, preview the match count, save the rule, and run it explicitly. Verify that disabling, editing, deleting, resetting and JSON export/import work. A selector with too many matches must pause without sending.
12. Open the synthetic caption page with captions visible and start caption translation. Verify that only the currently displayed cue is sent, and that seeking, pausing, changing playback speed and fullscreen keep the overlay aligned. Restore original captions and confirm that no subtitle file, video or audio was uploaded.
13. Open **PDF translation…** while paired. It opens only your instance’s fixed `/document` page. Select a local PDF there; the extension does not read the browser’s built-in PDF viewer, and no file or path travels from the extension to the site.
14. Revoke the device in the review instance. Subsequent extension requests are rejected, and cached text/translations from the revoked session are not shown.

## Permissions and data

- Required permissions: `activeTab`, `scripting`, `contextMenus`.
- Optional host permission: the extension declares `https://*/*` so it can support self-hosted instances at arbitrary HTTPS hostnames. At runtime it requests only the narrow origin entered by the user, such as `https://review.example/*`, and checks that exact grant before requests.
- No `tabs`, `history`, `webRequest`, `downloads`, cookies, declarative content scripts, remotely hosted code, or always-on host permissions.
- Website content and authentication information are declared for Firefox data collection consent. Only selected or visible text explicitly requested for translation, lookup or vocabulary saving is sent; the device token authenticates the paired browser. The extension does not read direct messages, cookies, page login tokens, hidden content or full page HTML, and does not upload video, audio or subtitle files.
- See [privacy-policy.en.md](privacy-policy.en.md) for the privacy-policy draft (the owner must publish it as a public HTTPS URL).

## Technical notes

- Source and reproducible build instructions: `https://github.com/Atomic994/TransStack` (`docs/EXTENSION.md`, `npm ci`, `npm run build:extension`).
- All extension JavaScript, HTML, CSS, and icons are bundled in the ZIP. No remote code or `eval` is used. The content security policy is `script-src 'self'; object-src 'none'`.
- The extension reads server capabilities from `GET /api/extension/v1/models`. Older servers continue to support basic translation; unsupported lookup/vocabulary/glossary features are hidden or clearly reported instead of sending incompatible requests.
- The review fixture uses a deterministic mock model so results are reproducible and do not consume real provider quota.
- Firefox package ID: `web-translation@transstack.local`. The uploaded ZIP is unsigned; AMO signing is required before permanent installation in release or beta Firefox.
