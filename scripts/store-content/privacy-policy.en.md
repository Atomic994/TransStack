# Privacy Policy — TransStack Web Translator

**Effective date:** [EFFECTIVE DATE]  
**Data controller:** [LEGAL CONTROLLER NAME]  
**Contact:** [CONTACT EMAIL]  
**Public policy URL:** [PUBLIC HTTPS URL]

This policy describes how the browser extension **译桌网页翻译 · TransStack** (version {{VERSION}}) handles information. The extension works only with a TransStack Server instance that you or your organization configures and pairs. A TransStack server operator may have a separate privacy policy for the server and the model providers it enables.

## Short version

- The extension sends selected or visible text to your configured TransStack server only when you explicitly request translation, lookup, or vocabulary saving.
- We do not sell data, show ads, build browsing profiles, or use data for credit, lending, insurance, or advertising.
- The extension does not store translated text or page content in site history, and it does not bundle any model-provider API key.

## Information processed by the extension

### 1. Text you choose to submit

When you press Translate, Translate selection, Look up, or Save to vocabulary, the extension sends the text you confirmed to the paired TransStack server. Depending on the action, this can include:

- text typed or pasted into the popup;
- selected page text and the target/source language and model selection;
- a short surrounding sentence, only if you separately tick the context option for lookup or vocabulary saving;
- eligible article paragraphs in the active tab after you explicitly turn on article translation, sent in batches as you scroll;
- visible public posts or comments on X/Twitter, YouTube, GitHub, Reddit and Discord web after you start platform translation;
- text inside a custom page region that you selected and explicitly asked to translate;
- currently displayed YouTube caption cues, timestamps and caption language state after you open captions and start caption translation;
- lookup definitions and optional context when you choose to save a vocabulary entry.

The extension does not read direct messages, cookies, page login tokens, hidden content or the full page HTML. It does not download subtitle files or upload video or audio.

The server processes the request and forwards it to the model or translation provider enabled by that server’s operator. The extension itself does not connect directly to third-party model providers and does not retain submitted text or translations in persistent storage.

### 2. Settings, pairing, and authentication information

To connect to your server, the extension stores the following in browser-local extension storage (IndexedDB for the extension origin):

- the TransStack server origin;
- a device pairing identifier, device token, and expiration time;
- optional model, target-language, and private-glossary choices;
- site-scoped preferences: normalized origin, source/target language, display mode, and whether selection or platform-adapter controls are disabled;
- custom site rules: domain, path prefix, CSS selector, language, display mode, scope and enabled/dynamic switches.

The device token is used as an authorization credential for requests to the paired server. It is kept in the extension-origin background context and is not exposed to web pages or content scripts. Passwords and model-provider API keys are not stored by the extension.

### 3. Page processing

After you enable a function on a page, the extension reads the relevant page content locally so it can send only the selected passage, visible article paragraphs, visible public posts/comments, the chosen custom region, or currently displayed caption cues. Platform and custom-rule translation never starts on hover or automatically. Code, form, password and payment areas are excluded by default. The page URL is used locally to check eligibility and match origin-scoped preferences or custom rules. The extension does not include the page URL, path, title, cookies, page tokens or browsing history in translation request bodies, does not read hidden content or the full page HTML, and does not build a browsing history.

## How information is used

Information is used only to:

- perform a translation, lookup, or vocabulary save that you requested;
- authenticate and manage your paired device;
- remember your language, model, display-mode, and site preferences;
- protect the service from abuse, as configured on your TransStack server.

We do not use information for advertising, profiling, sale, creditworthiness, lending, or insurance decisions.

## Sharing and service providers

The extension sends confirmed text only to the TransStack Server instance you configure. That server’s operator decides which model or translation providers it enables and how long server logs are retained. Standard network requests also expose ordinary connection metadata (such as IP address and request time) to the server you contact.

We do not sell personal information. We do not share extension data with advertisers or data brokers. If you use a server operated by someone else, review that operator’s privacy notice and provider list.

## Retention and deletion

- **Extension-local settings, custom rules and device token:** kept until you edit or delete them, change the server, disconnect the device, revoke the device on the TransStack website, clear extension data, or uninstall the extension.
- **Page and translation content:** held only in background memory while a task or page session is active. It is cleared when the browser restarts, the task ends, the original page is restored, or the instance, device, or account changes. Extension translations are not written to site history.
- **Server-side records:** controlled by the operator of the TransStack instance you use. Contact that operator to request access, correction, or deletion of server records.

You can clear saved site preferences from the extension popup, disconnect the device in extension settings, revoke devices in the TransStack website, or uninstall the extension to remove local extension data.

## Security

The extension uses HTTPS for server communication, requests host access only for the server origin you configure, validates extension messages, and keeps authorization credentials out of page content scripts. No method of transmission or storage is completely secure; use a trusted server and protect your account credentials.

## Children’s privacy

The extension is a general-purpose translation tool and is not directed to children. Do not use it to submit information from children without appropriate authorization.

## Changes

Material changes to this policy will be reflected in an updated effective date and published at the public policy URL before they apply to a new extension release.

## Contact

Questions or requests about this policy can be sent to [CONTACT EMAIL]. For data held by a self-hosted or third-party TransStack server, contact that server’s operator.
