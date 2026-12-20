"""Real-browser V10 acceptance for the unpacked development extension.

Run with the preview fixture server and a dev extension build:
  npm run preview:local
  npm run build:extension -- --dev
  python tests/browser/extension_v10_acceptance.py --browser chrome --browser edge --browser firefox

All pages under /__fixtures/v10-* are synthetic. This script does not log in to
real social sites and does not claim live-site DOM coverage.
"""

from __future__ import annotations

import argparse
import json
import time
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from urllib.parse import urlsplit

from selenium.webdriver.common.action_chains import ActionChains
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.common.exceptions import NoAlertPresentException, UnexpectedAlertPresentException

import extension_acceptance as base


def rpc_popup(driver: Any, message: dict[str, Any], site_url: str | None = None) -> Any:
    driver.switch_to.window(base.EXTENSION_PAGE)
    return base.popup_message(driver, message, site_url or base.HELP)


def rpc_extension(driver: Any, message: dict[str, Any]) -> Any:
    driver.switch_to.window(base.EXTENSION_PAGE)
    return base.popup_rpc(driver, message)


def open_site(driver: Any, url: str) -> str:
    driver.switch_to.new_window("tab")
    driver.get(url)
    handle = driver.current_window_handle
    base.wait_until(lambda: driver.execute_script("return document.readyState") == "complete", label="site ready")
    return handle


def switch(driver: Any, handle: str) -> None:
    driver.switch_to.window(handle)


def grant_runtime_host(driver: Any, extension_base: str, browser: str, origin: str) -> None:
    extension_id = extension_base.rsplit("/", 1)[-1]
    scheme = urlsplit(origin).scheme
    original = driver.current_window_handle
    driver.switch_to.new_window("tab")
    driver.get("edge://extensions/" if browser == "edge" else "chrome://extensions/")
    base.wait_until(lambda: driver.execute_script("return typeof chrome !== 'undefined' && Boolean(chrome.developerPrivate)"),
                    label="developerPrivate page")
    result = base.async_script(
        driver,
        """
        const call = (method, ...values) => new Promise((resolve, reject) => {
          try {
            const maybe = chrome.developerPrivate[method](...values, value => {
              if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
              else resolve(value);
            });
            if (maybe && maybe.then) maybe.then(resolve, reject);
          } catch (error) { reject(error); }
        });
        await call("addHostPermission", args[0], args[1]);
        return true;
        """,
        extension_id, f"{scheme}://localhost/*",
    )
    if not result["ok"]:
        raise AssertionError(f"Could not grant runtime host: {result['error']}")
    driver.close()
    switch(driver, original)


def open_options(driver: Any, extension_base: str, browser: str) -> None:
    if browser in ("chrome", "edge"):
        grant_runtime_host(driver, extension_base, browser, base.ORIGIN)
    else:
        driver.set_context("chrome")
        driver.execute_script("Services.prefs.setBoolPref('extensions.webextOptionalPermissionPrompts', false);")
        driver.set_context("content")
    driver.get(extension_base + "/options.html")
    origin = base.wait_until(
        lambda: driver.find_element(By.ID, "origin") if driver.find_elements(By.ID, "origin") else None,
        label="options origin",
    )
    origin.send_keys(base.ORIGIN)
    driver.find_element(By.ID, "save").click()
    base.wait_until(
        lambda: driver.find_element(By.ID, "note").text or driver.find_element(By.ID, "error").text,
        timeout=8, label="host permission result",
    )
    if driver.find_element(By.ID, "error").text:
        raise AssertionError("Host permission was not granted: " + driver.find_element(By.ID, "error").text)


def shadow_button(driver: Any, kind: str, names: set[str], index: int = 0) -> None:
    hosts = driver.find_elements(By.CSS_SELECTOR, f'[data-transstack-overlay="{kind}"]')
    if len(hosts) <= index:
        raise AssertionError(f"Missing {kind} overlay at index {index}")
    root = hosts[index].shadow_root
    button = base.wait_until(
        lambda: next((item for item in root.find_elements(By.CSS_SELECTOR, "button")
                      if item.text.strip() in names and item.is_enabled() and item.is_displayed()), None),
        label=f"{kind} button {sorted(names)}",
    )
    button.click()


def current_alert(driver: Any) -> Any:
    try:
        return driver.switch_to.alert
    except NoAlertPresentException:
        return None


def click_and_answer_confirm(driver: Any, element: Any, accept: bool) -> str:
    try:
        element.click()
    except UnexpectedAlertPresentException:
        pass
    alert = base.wait_until(lambda: current_alert(driver), label="confirmation dialog")
    message = alert.text
    if accept:
        alert.accept()
    else:
        alert.dismiss()
    return message


def shadow_button_with_confirm(driver: Any, kind: str, names: set[str], accept: bool) -> str:
    hosts = driver.find_elements(By.CSS_SELECTOR, f'[data-transstack-overlay="{kind}"]')
    if not hosts:
        raise AssertionError(f"Missing {kind} overlay")
    root = hosts[0].shadow_root
    button = base.wait_until(
        lambda: next((item for item in root.find_elements(By.CSS_SELECTOR, "button")
                      if item.text.strip() in names and item.is_enabled() and item.is_displayed()), None),
        label=f"{kind} button {sorted(names)}",
    )
    return click_and_answer_confirm(driver, button, accept)


def toolbar_phase(driver: Any, kind: str) -> str:
    host = base.overlay_host(driver, kind)
    return host.get_attribute("data-phase") or ""


def wait_platform_translation(driver: Any, timeout: float = 15) -> str:
    def read() -> str:
        hosts = driver.find_elements(By.CSS_SELECTOR, '[data-transstack-overlay="platform-item"]')
        for host in hosts:
            text = host.shadow_root.find_element(By.CSS_SELECTOR, ".translation").text.strip()
            if text and not text.startswith(("正在翻译", "Translating")):
                return text
        return ""
    return base.wait_until(read, timeout=timeout, label="platform translation")


def wait_rule_translation(driver: Any, selector: str, timeout: float = 15) -> str:
    def read() -> str:
        host = driver.execute_script(
            """
            const source = document.querySelector(arguments[0]);
            const next = source?.nextElementSibling;
            return next?.matches('[data-transstack-overlay="rule-translation"]') ? next : null;
            """,
            selector,
        )
        if not host:
            return ""
        return host.shadow_root.find_element(By.CSS_SELECTOR, ".translation").text.strip()
    return base.wait_until(read, timeout=timeout, label=f"rule translation {selector}")


def batch_count() -> int:
    return len([item for item in base.trace() if item["path"].endswith("/batch")])


def batch_payloads() -> list[dict[str, Any]]:
    return [item["body"] for item in base.trace() if item["path"].endswith("/batch")]


def request_text() -> str:
    return json.dumps(base.trace(), ensure_ascii=False)


def save_rule(driver: Any, rule: dict[str, Any]) -> dict[str, Any]:
    return rpc_extension(driver, {"type": "saveRule", "rule": rule})


def restore_platform(driver: Any) -> None:
    shadow_button(driver, "platform-toolbar", {"Restore original", "恢复原文"})
    base.wait_until(
        lambda: not driver.find_elements(By.CSS_SELECTOR, '[data-transstack-overlay="platform-toolbar"]'),
        label="platform restore",
    )


def check_modifier(driver: Any, site_handle: str, popup_handle: str, page: str) -> dict[str, bool]:
    switch(driver, popup_handle)
    general = rpc_extension(driver, {"type": "generalSnapshot"})
    general["modifierClick"] = "ctrlOrMeta"
    rpc_extension(driver, {"type": "saveGeneral", "general": general})
    switch(driver, site_handle)
    driver.get(page)
    base.wait_until(lambda: driver.find_elements(By.ID, "modifier-paragraph"), label="modifier fixture")
    base.clear_trace()
    rpc_popup(driver, {"type": "toggleSelectionTool"}, page)
    switch(driver, site_handle)
    time.sleep(0.5)
    paragraph = driver.find_element(By.ID, "modifier-paragraph")
    ActionChains(driver).move_to_element(paragraph).perform()
    time.sleep(0.25)
    hover_requests = len(base.trace())
    ActionChains(driver).key_down(Keys.CONTROL).click(paragraph).key_up(Keys.CONTROL).perform()
    base.wait_until(lambda: len(base.trace()) > hover_requests, timeout=8, label="modifier paragraph request")
    paragraph_payload = base.trace()[-1]["body"]
    paragraph_ok = paragraph_payload.get("text") == "Ctrl or Command click should translate this paragraph."
    ActionChains(driver).send_keys(Keys.ESCAPE).perform()
    time.sleep(0.3)

    before_link = len(base.trace())
    link = driver.find_element(By.ID, "safe-link")
    ActionChains(driver).key_down(Keys.CONTROL).click(link).key_up(Keys.CONTROL).perform()
    base.wait_until(lambda: driver.execute_script("return window.__linkClicks") == 1, label="link click not intercepted")
    link_ok = len(base.trace()) == before_link

    before_keys = len(base.trace())
    driver.find_element(By.ID, "modifier-shortcut").click()
    ActionChains(driver).key_down(Keys.CONTROL).send_keys("f").key_up(Keys.CONTROL).perform()
    time.sleep(0.3)
    ActionChains(driver).send_keys(Keys.ESCAPE).perform()
    ActionChains(driver).key_down(Keys.CONTROL).send_keys("c").key_up(Keys.CONTROL).perform()
    time.sleep(0.3)
    keys_ok = len(base.trace()) == before_keys
    return {
        "v10_modifier_click_translates_paragraph": paragraph_ok,
        "v10_hover_does_not_translate": hover_requests == 0,
        "v10_ctrl_click_link_not_intercepted": link_ok,
        "v10_ctrl_f_c_not_intercepted": keys_ok,
    }


def check_platforms(driver: Any, popup_handle: str) -> dict[str, bool]:
    checks: dict[str, bool] = {}
    switch(driver, popup_handle)
    general = rpc_extension(driver, {"type": "generalSnapshot"})
    original_x = dict(general["platforms"]["x"])
    original_reddit = dict(general["platforms"]["reddit"])
    general["platforms"]["x"] = {**original_x, "confirmBeforeTranslate": False}
    rpc_extension(driver, {"type": "saveGeneral", "general": general})
    for name in ["x", "github", "reddit", "discord"]:
        url = f"{base.ORIGIN}/__fixtures/v10-{name}.html"
        switch(driver, popup_handle)
        handle = open_site(driver, url)
        base.clear_trace()
        preview = rpc_popup(driver, {"type": "previewPlatform", "view": "visible"}, url)
        checks[f"v10_{name}_preview_is_explicit"] = preview["count"] > 0 and base.trace() == []
        rpc_popup(driver, {"type": "startPlatform", "view": "visible", "confirmed": True}, url)
        switch(driver, handle)
        base.wait_until(lambda: driver.find_elements(By.CSS_SELECTOR, '[data-transstack-overlay="platform-toolbar"]'),
                        label=f"{name} platform toolbar")
        if name == "x":
            base.wait_until(lambda: batch_count() >= 1, timeout=8, label="x slow batch")
            shadow_button(driver, "platform-toolbar", {"Stop", "停止"})
            base.wait_until(lambda: toolbar_phase(driver, "platform-toolbar") == "paused", label="x stop")
            stopped_count = batch_count()
            time.sleep(2.4)
            checks["v10_x_stop_does_not_auto_replay"] = batch_count() == stopped_count
            shadow_button(driver, "platform-toolbar", {"Retry failed", "重试失败项"})
            translation = wait_platform_translation(driver)
            payload = request_text()
            checks["v10_x_visible_translation"] = bool(translation)
            checks["v10_x_excludes_private_hidden_code_form_reply"] = all(
                marker not in payload for marker in [
                    "HIDDEN CONTENT", "FORM CONTENT", "NOT FOR TRANSLATION", "PRIVATE MESSAGE",
                    "public reply that should be optional",
                ]
            )
            shadow_button(driver, "platform-item", {"Retranslate", "重译"})
            base.wait_until(lambda: batch_count() >= stopped_count + 2, timeout=10, label="x retranslate")
            shadow_button(driver, "platform-item", {"Undo", "撤销"})
            checks["v10_x_retranslate_and_undo"] = (
                len(driver.find_elements(By.CSS_SELECTOR, '[data-transstack-overlay="platform-item"]')) == 1
            )
            before_reopen = batch_count()
            shadow_button(driver, "platform-toolbar", {"Translate current view", "翻译当前视图"})
            base.wait_until(
                lambda: len(driver.find_elements(By.CSS_SELECTOR, '[data-transstack-overlay="platform-item"]')) == 2
                and toolbar_phase(driver, "platform-toolbar") == "done",
                timeout=8, label="x undo can be reopened",
            )
            checks["v10_x_undo_can_be_reopened_without_resend"] = batch_count() == before_reopen
            restore_platform(driver)
            checks["v10_x_restore_original"] = not driver.find_elements(
                By.CSS_SELECTOR, '[data-transstack-overlay="platform-toolbar"], [data-transstack-overlay="platform-item"]'
            )
        else:
            translation = wait_platform_translation(driver)
            payload = request_text()
            checks[f"v10_{name}_translation"] = bool(translation)
            checks[f"v10_{name}_excludes_hidden_code_form"] = all(
                marker not in payload for marker in [
                    "HIDDEN NOT", "FORM NOT", "CODE NOT", "CODE BLOCK NOT FOR TRANSLATION",
                    "QUOTE NOT FOR TRANSLATION", "PRIVATE MESSAGE",
                ]
            )
            if name == "reddit":
                checks["v10_reddit_includes_post_title"] = "Fixture post title" in payload
            restore_platform(driver)
        driver.close()
        switch(driver, popup_handle)
    switch(driver, popup_handle)
    general = rpc_extension(driver, {"type": "generalSnapshot"})
    general["platforms"]["reddit"] = {
        **original_reddit, "confirmBeforeTranslate": False, "skipCode": False, "skipQuotes": False,
    }
    rpc_extension(driver, {"type": "saveGeneral", "general": general})
    url = f"{base.ORIGIN}/__fixtures/v10-reddit.html"
    handle = open_site(driver, url)
    base.clear_trace()
    rpc_popup(driver, {"type": "startPlatform", "view": "visible", "confirmed": True}, url)
    switch(driver, handle)
    base.wait_until(lambda: driver.find_elements(By.CSS_SELECTOR, '[data-transstack-overlay="platform-toolbar"]'),
                    label="reddit configurable skip toolbar")
    wait_platform_translation(driver)
    payload = request_text()
    checks["v10_reddit_code_and_quote_skip_configurable"] = (
        "CODE BLOCK NOT FOR TRANSLATION" in payload and "QUOTE NOT FOR TRANSLATION" in payload
    )
    restore_platform(driver)
    driver.close()
    switch(driver, popup_handle)
    general = rpc_extension(driver, {"type": "generalSnapshot"})
    general["platforms"]["x"] = original_x
    general["platforms"]["reddit"] = original_reddit
    rpc_extension(driver, {"type": "saveGeneral", "general": general})
    return checks


def check_platform_dedup_and_edits(driver: Any, popup_handle: str) -> dict[str, bool]:
    checks: dict[str, bool] = {}
    switch(driver, popup_handle)
    general = rpc_extension(driver, {"type": "generalSnapshot"})
    original = dict(general["platforms"]["x"])
    general["platforms"]["x"] = {
        **original, "enabled": True, "includeReplies": False, "confirmBeforeTranslate": False,
        "maxItems": 60, "maxCharacters": 12_000,
    }
    rpc_extension(driver, {"type": "saveGeneral", "general": general})
    url = f"{base.ORIGIN}/__fixtures/v10-x.html"
    switch(driver, popup_handle)
    handle = open_site(driver, url)
    base.clear_trace()
    rpc_popup(driver, {"type": "startPlatform", "view": "visible", "confirmed": True}, url)
    switch(driver, handle)
    base.wait_until(lambda: toolbar_phase(driver, "platform-toolbar") == "done", timeout=12, label="x dedup baseline")
    initial_batches = batch_count()
    initial_overlays = len(driver.find_elements(By.CSS_SELECTOR, '[data-transstack-overlay="platform-item"]'))
    payload = batch_payloads()[-1] if batch_payloads() else {}
    segments = payload.get("segments") or []
    checks["v10_platform_request_metadata"] = (
        payload.get("taskType") == "social_post" and payload.get("platform") == "x"
        and bool(payload.get("site")) and bool(payload.get("terminologyVersion"))
        and bool(payload.get("clientVersion")) and bool(payload.get("idempotencyKey"))
        and all(item.get("itemId") and item.get("contentHash") for item in segments)
    )
    driver.execute_script("""
      const old = document.querySelector("#tweet-one");
      const clone = old.cloneNode(true);
      clone.querySelectorAll("[data-transstack-overlay]").forEach(node => node.remove());
      old.replaceWith(clone);
    """)
    base.wait_until(
        lambda: driver.execute_script(
            "const node = document.querySelector('#tweet-one');"
            "return Boolean(node && node.querySelector('[data-transstack-overlay=\"platform-item\"]'));"
        ),
        label="x virtual-list overlay adopted",
    )
    checks["v10_platform_rerender_reuses_translation"] = (
        batch_count() == initial_batches
        and len(driver.find_elements(By.CSS_SELECTOR, '[data-transstack-overlay="platform-item"]')) == initial_overlays
    )
    driver.execute_script("""
      const source = document.querySelector("#tweet-one");
      const duplicate = source.cloneNode(true);
      duplicate.removeAttribute("id");
      duplicate.setAttribute("data-item-id", "tweet-one");
      duplicate.querySelectorAll("[data-transstack-overlay]").forEach(node => node.remove());
      source.after(duplicate);
    """)
    time.sleep(0.5)
    checks["v10_platform_duplicate_node_not_resent"] = (
        batch_count() == initial_batches
        and len(driver.find_elements(By.CSS_SELECTOR, '[data-transstack-overlay="platform-item"]')) == initial_overlays
    )
    driver.execute_script("""
      const duplicate = document.querySelector('[data-item-id="tweet-one"]');
      if (duplicate) duplicate.remove();
      const text = document.querySelector("#tweet-one [data-testid=tweetText]");
      text.textContent = "Edited fixture post after virtual-list rerender.";
    """)
    base.wait_until(
        lambda: any(
            "Edited fixture post after virtual-list rerender." in segment.get("text", "")
            for item in batch_payloads()
            for segment in item.get("segments", [])
        ),
        timeout=10, label="edited platform item resubmitted",
    )
    checks["v10_platform_edit_retranslates"] = batch_count() > initial_batches
    restore_platform(driver)
    switch(driver, popup_handle)
    general = rpc_extension(driver, {"type": "generalSnapshot"})
    general["platforms"]["x"] = original
    rpc_extension(driver, {"type": "saveGeneral", "general": general})
    switch(driver, handle)
    driver.close()
    switch(driver, popup_handle)
    return checks


def check_platform_confirm_and_limits(driver: Any, popup_handle: str) -> dict[str, bool]:
    checks: dict[str, bool] = {}
    switch(driver, popup_handle)
    general = rpc_extension(driver, {"type": "generalSnapshot"})
    original = dict(general["platforms"]["x"])
    general["platforms"]["x"] = {
        **original, "enabled": True, "includeReplies": False, "confirmBeforeTranslate": True,
        "maxItems": 60, "maxCharacters": 12_000,
    }
    rpc_extension(driver, {"type": "saveGeneral", "general": general})

    url = f"{base.ORIGIN}/__fixtures/v10-x.html"
    handle = open_site(driver, url)
    base.clear_trace()
    rpc_popup(driver, {"type": "startPlatform", "view": "visible", "confirmed": True}, url)
    switch(driver, handle)
    base.wait_until(lambda: toolbar_phase(driver, "platform-toolbar") == "done", timeout=12, label="confirm baseline")
    driver.execute_script(
        """
        const article = document.createElement("article");
        article.dataset.testid = "tweet";
        article.id = "confirm-tweet";
        const text = document.createElement("div");
        text.dataset.testid = "tweetText";
        text.textContent = "This newly visible post should ask for confirmation first.";
        article.append(text);
        document.querySelector("#tweet-one").after(article);
        """)
    base.clear_trace()
    cancelled = shadow_button_with_confirm(driver, "platform-toolbar",
                                           {"Translate current view", "翻译当前视图"}, False)
    time.sleep(0.5)
    checks["v10_platform_confirm_cancel_sends_nothing"] = (
        "1" in cancelled and base.trace() == []
    )
    accepted = shadow_button_with_confirm(driver, "platform-toolbar",
                                          {"Translate current view", "翻译当前视图"}, True)
    base.wait_until(lambda: batch_count() >= 1, timeout=8, label="confirmed platform request")
    checks["v10_platform_confirm_accept_sends_once"] = (
        "1" in accepted and batch_count() == 1 and
        "This newly visible post should ask for confirmation first." in request_text()
    )
    checks["v10_platform_confirm_discloses_model_and_personal_data"] = (
        "configured TransStack instance and its model provider" in accepted
        and "personal information" in accepted
    )
    restore_platform(driver)
    driver.close()

    switch(driver, popup_handle)
    general["platforms"]["x"] = {
        **original, "enabled": True, "includeReplies": False, "confirmBeforeTranslate": True,
        "maxItems": 60, "maxCharacters": 500,
    }
    rpc_extension(driver, {"type": "saveGeneral", "general": general})
    limit_url = url + "?batch=limits"
    base.clear_trace()
    handle = open_site(driver, limit_url)
    rpc_popup(driver, {"type": "startPlatform", "view": "visible", "confirmed": True}, limit_url)
    switch(driver, handle)
    base.wait_until(lambda: toolbar_phase(driver, "platform-toolbar") == "limit", timeout=12, label="platform limit")
    first_payloads = batch_payloads()
    checks["v10_platform_character_limit_pauses_after_one"] = (
        len(first_payloads) == 1 and len(first_payloads[0]["segments"]) == 1 and
        len(first_payloads[0]["segments"][0]["text"]) > 500
    )
    shadow_button(driver, "platform-toolbar", {"Continue", "继续"})
    base.wait_until(
        lambda: len(driver.find_elements(By.CSS_SELECTOR, '[data-transstack-overlay="platform-item"]')) == 3 and
        toolbar_phase(driver, "platform-toolbar") == "done",
        timeout=12, label="platform second batch",
    )
    payloads = batch_payloads()
    sent = [segment["text"] for payload in payloads for segment in payload["segments"]]
    checks["v10_platform_continue_does_not_repeat_finished_item"] = (
        len(payloads) == 2 and len(sent) == 3 and
        sum("The long fixture paragraph" in text for text in sent) == 1
    )
    restore_platform(driver)
    driver.close()
    switch(driver, popup_handle)
    general["platforms"]["x"] = original
    rpc_extension(driver, {"type": "saveGeneral", "general": general})
    return checks


def check_platform_image_ocr(driver: Any, popup_handle: str) -> dict[str, bool]:
    checks: dict[str, bool] = {}
    switch(driver, popup_handle)
    general = rpc_extension(driver, {"type": "generalSnapshot"})
    original = dict(general["platforms"]["x"])
    general["platforms"]["x"] = {
        **original, "enabled": True, "includeReplies": False, "confirmBeforeTranslate": False,
        "maxItems": 60, "maxCharacters": 12_000, "imageOcr": True,
    }
    rpc_extension(driver, {"type": "saveGeneral", "general": general})
    url = f"{base.ORIGIN}/__fixtures/v10-x.html"
    handle = open_site(driver, url)
    base.clear_trace()
    preview = rpc_popup(driver, {"type": "previewPlatform", "view": "visible"}, url)
    checks["v10_platform_ocr_preview_counts_images"] = preview.get("images", 0) >= 1 and preview.get("count", 0) >= 1
    rpc_popup(driver, {"type": "startPlatform", "view": "visible", "confirmed": True}, url)
    switch(driver, handle)
    base.wait_until(lambda: toolbar_phase(driver, "platform-toolbar") == "done", timeout=15, label="platform OCR done")
    payload = request_text()
    checks["v10_platform_image_ocr_merges_text"] = (
        "OCR fixture text from the product diagram." in payload and "E27 socket" in payload
    )
    restore_platform(driver)
    driver.close()
    switch(driver, popup_handle)
    general["platforms"]["x"] = original
    rpc_extension(driver, {"type": "saveGeneral", "general": general})
    return checks


def check_rules(driver: Any, popup_handle: str) -> dict[str, bool]:
    checks: dict[str, bool] = {}
    url = f"{base.ORIGIN}/__fixtures/v10-rules.html"
    switch(driver, popup_handle)
    base.clear_trace()
    rule = save_rule(driver, {
        "id": "v10-fixture-rule", "name": "V10 fixture", "host": "localhost",
        "pathPrefix": "/__fixtures/v10-rules.html", "selector": "#rule-body",
        "sourceLanguage": "auto", "targetLanguage": "zh-CN", "displayMode": "bilingual",
        "scope": "region", "includeDynamic": True, "enabled": True,
    })
    handle = open_site(driver, url)
    preview = rpc_popup(driver, {"type": "previewRuleSelector", "selector": "#rule-body"}, url)
    checks["v10_rule_selector_preview"] = preview.get("valid") is True and preview.get("count") == 1 and preview.get("blockCount", 0) >= 3
    rpc_popup(driver, {"type": "startRules", "ruleId": rule["id"]}, url)
    switch(driver, handle)
    base.wait_until(lambda: driver.find_elements(By.CSS_SELECTOR, '[data-transstack-overlay="rules-toolbar"]'),
                    label="rules toolbar")
    base.wait_until(lambda: batch_count() >= 1, timeout=8, label="rules slow batch")
    shadow_button(driver, "rules-toolbar", {"Stop", "停止"})
    base.wait_until(lambda: toolbar_phase(driver, "rules-toolbar") == "paused", label="rule stop")
    stopped = batch_count()
    time.sleep(2.4)
    checks["v10_rule_stop_does_not_auto_replay"] = batch_count() == stopped
    shadow_button(driver, "rules-toolbar", {"Retry failed", "重试失败块"})
    translated = wait_rule_translation(driver, "#rule-p1")
    payload = request_text()
    checks["v10_rule_translates_region"] = bool(translated)
    checks["v10_rule_excludes_code_form"] = "CODE NOT FOR TRANSLATION" not in payload and "FORM NOT FOR TRANSLATION" not in payload
    base.wait_until(lambda: driver.find_elements(By.ID, "rule-dynamic"), timeout=5, label="dynamic rule content")
    dynamic = wait_rule_translation(driver, "#rule-dynamic", timeout=15)
    checks["v10_rule_includes_dynamic_content"] = bool(dynamic)
    before_edit = batch_count()
    driver.execute_script(
        "document.querySelector('#rule-p2').textContent = "
        "'Edited rule paragraph after the first translation completed.';"
    )
    base.wait_until(
        lambda: any(
            "Edited rule paragraph after the first translation completed." in segment.get("text", "")
            for item in batch_payloads()
            for segment in item.get("segments", [])
        ),
        timeout=10, label="edited rule block resubmitted",
    )
    checks["v10_rule_edit_retranslates"] = batch_count() > before_edit
    before_language_change = batch_count()
    save_rule(driver, {**rule, "targetLanguage": "de"})
    switch(driver, handle)
    base.wait_until(lambda: batch_count() > before_language_change, timeout=10, label="rule language update")
    updated_payload = batch_payloads()[-1]
    checks["v10_rule_language_change_clears_old_cache"] = updated_payload.get("targetLanguage") == "de"
    shadow_button(driver, "rules-toolbar", {"Restore original", "恢复原文"})
    base.wait_until(lambda: not driver.find_elements(By.CSS_SELECTOR, '[data-transstack-overlay="rules-toolbar"]'),
                    label="rule restore")

    save_rule(driver, {**rule, "selector": ".many .card"})
    base.clear_trace()
    rpc_popup(driver, {"type": "startRules", "ruleId": rule["id"]}, url)
    switch(driver, handle)
    host = base.overlay_host(driver, "rules-toolbar")
    base.wait_until(lambda: host.get_attribute("data-issue") == "too_many_matches", label="too many rule matches")
    time.sleep(0.8)
    checks["v10_rule_too_many_pauses_without_sending"] = base.trace() == []
    shadow_button(driver, "rules-toolbar", {"Restore original", "恢复原文"})

    exported = rpc_extension(driver, {"type": "exportRules"})
    payload = json.loads(exported)
    payload["rules"][0]["name"] = "Imported fixture"
    rpc_extension(driver, {"type": "importRules", "payload": exported.replace("V10 fixture", "Imported fixture")})
    imported = rpc_extension(driver, {"type": "rulesSnapshot"})
    checks["v10_rule_json_export_import"] = any(item["name"] == "Imported fixture" for item in imported)
    switch(driver, handle)
    save_rule(driver, {**rule, "name": "Imported fixture", "selector": "#rule-body"})
    base.clear_trace()
    rpc_popup(driver, {"type": "startRules", "ruleId": rule["id"]}, url)
    switch(driver, handle)
    wait_rule_translation(driver, "#rule-p1")
    driver.execute_script("history.pushState({}, '', '?spa=1');")
    base.wait_until(
        lambda: not driver.find_elements(By.CSS_SELECTOR, '[data-transstack-overlay="rules-toolbar"], '
                                           '[data-transstack-overlay="rule-translation"]'),
        timeout=5, label="rule SPA cleanup",
    )
    after_navigation = batch_count()
    time.sleep(1.2)
    checks["v10_rule_spa_navigation_restores"] = batch_count() == after_navigation
    rpc_extension(driver, {"type": "resetRules"})
    checks["v10_rule_reset_to_default"] = rpc_extension(driver, {"type": "rulesSnapshot"}) == []
    switch(driver, handle)
    driver.close()
    switch(driver, popup_handle)
    return checks


def check_languages(driver: Any, popup_handle: str) -> dict[str, bool]:
    checks: dict[str, bool] = {}
    url = f"{base.ORIGIN}/__fixtures/v10-languages.html"
    switch(driver, popup_handle)
    base.clear_trace()
    rpc_extension(driver, {"type": "saveSitePreference", "origin": base.ORIGIN,
                           "preference": {"sourceLanguage": "ja", "targetLanguage": "zh-CN", "displayMode": "bilingual"}})
    handle = open_site(driver, url)
    rpc_popup(driver, {"type": "startArticle"}, url)
    switch(driver, handle)
    base.wait_until(lambda: driver.find_elements(By.CSS_SELECTOR, '[data-transstack-overlay="article-toolbar"]'),
                    label="language article toolbar")
    payload = base.trace()
    translations = {
        selector: base.translation_text(driver, selector, timeout=15)
        for selector in ["#lang-zh", "#lang-en", "#lang-ja", "#lang-ko", "#lang-fr", "#lang-de"]
    }
    checks["v10_six_language_fixture_translates"] = all(bool(value) for value in translations.values())
    checks["v10_manual_source_language_reaches_request"] = all(
        item["body"].get("sourceLanguage") == "ja"
        for item in payload if item["path"].endswith(("/translate", "/batch"))
    )
    technical = base.translation_text(driver, "#technical", timeout=15)
    checks["v10_technical_terms_preserved"] = all(token in technical for token in ["E27", "220–240 V", "LS325"])
    shadow_button(driver, "article-toolbar", {"Restore original", "恢复原文"})
    driver.close()
    return checks


def check_youtube(driver: Any, popup_handle: str) -> dict[str, bool]:
    checks: dict[str, bool] = {}
    url = f"{base.ORIGIN}/__fixtures/v10-youtube.html"
    switch(driver, popup_handle)
    base.clear_trace()
    handle = open_site(driver, url)
    preview = rpc_popup(driver, {"type": "previewPlatform", "view": "captions"}, url)
    checks["v10_youtube_preview_displayed_caption"] = preview.get("count", 0) >= 1 and base.trace() == []
    rpc_popup(driver, {"type": "startPlatform", "view": "captions", "confirmed": True}, url)
    switch(driver, handle)
    toolbar = base.overlay_host(driver, "youtube-toolbar")
    base.wait_until(lambda: toolbar.get_attribute("data-caption-status") == "displayed", label="youtube displayed caption")
    base.wait_until(lambda: bool(toolbar.get_attribute("data-cue-translation")), label="youtube cue translation")
    payload = request_text()
    checks["v10_youtube_only_displayed_cue_sent"] = "これは表示中の日本語字幕です。" in payload and "Fixture video title" not in payload
    checks["v10_youtube_caption_language_state"] = (
        toolbar.get_attribute("data-caption-language") == "ja"
        and toolbar.get_attribute("data-caption-status") == "displayed"
    )

    driver.find_element(By.ID, "rate").click()
    base.wait_until(lambda: toolbar.get_attribute("data-video-rate") == "1.5", label="youtube rate")
    driver.find_element(By.ID, "pause").click()
    base.wait_until(lambda: toolbar.get_attribute("data-video-paused") == "true", label="youtube pause")
    driver.find_element(By.ID, "pause").click()
    before_seek = batch_count()
    driver.find_element(By.ID, "seek").click()
    base.wait_until(lambda: batch_count() > before_seek, timeout=8, label="youtube seek cue batch")
    shadow_button(driver, "youtube-toolbar", {"Stop", "停止"})
    base.wait_until(lambda: toolbar_phase(driver, "youtube-toolbar") == "paused", label="youtube stop")
    stopped = batch_count()
    time.sleep(2.4)
    checks["v10_youtube_stop_does_not_auto_resume"] = batch_count() == stopped
    shadow_button(driver, "youtube-toolbar", {"Retry failed", "重试失败项"})
    base.wait_until(lambda: bool(toolbar.get_attribute("data-cue-translation")), timeout=12, label="youtube continued cue")
    checks["v10_youtube_seek_reuses_timeline"] = "Deliberate slow fixture" in (toolbar.get_attribute("data-active-cue") or "")

    shadow_button_with_confirm(
        driver, "youtube-toolbar", {"Translate page content", "翻译页面内容"}, True,
    )
    base.wait_until(
        lambda: sum(
            host.is_displayed()
            for host in driver.find_elements(By.CSS_SELECTOR, '[data-transstack-overlay="platform-item"]')
        ) >= 1
        and toolbar_phase(driver, "youtube-toolbar") == "done",
        timeout=12, label="youtube page content",
    )
    item_count = sum(
        host.is_displayed()
        for host in driver.find_elements(By.CSS_SELECTOR, '[data-transstack-overlay="platform-item"]')
    )
    shadow_button(driver, "platform-item", {"Undo", "撤销"})
    base.wait_until(
        lambda: sum(
            host.is_displayed()
            for host in driver.find_elements(By.CSS_SELECTOR, '[data-transstack-overlay="platform-item"]')
        ) == item_count - 1,
        label="youtube page item undo",
    )
    shadow_button_with_confirm(
        driver, "youtube-toolbar", {"Translate page content", "翻译页面内容"}, True,
    )
    base.wait_until(
        lambda: sum(
            host.is_displayed()
            for host in driver.find_elements(By.CSS_SELECTOR, '[data-transstack-overlay="platform-item"]')
        ) == item_count,
        label="youtube page item reopened",
    )
    checks["v10_youtube_item_undo_can_be_reopened"] = True

    driver.find_element(By.ID, "toggle-captions").click()
    base.wait_until(lambda: toolbar.get_attribute("data-caption-status") == "hidden", label="youtube captions off")
    driver.find_element(By.ID, "toggle-captions").click()
    base.wait_until(lambda: toolbar.get_attribute("data-caption-status") == "displayed", label="youtube captions on")
    async_result = base.async_script(
        driver,
        "await document.querySelector('#player').requestFullscreen(); return Boolean(document.fullscreenElement);",
    )
    if async_result["ok"] and async_result["value"]:
        base.wait_until(
            lambda: driver.execute_script("return arguments[0].parentElement?.id === 'player'", toolbar),
            label="youtube fullscreen host",
        )
        base.async_script(driver, "if (document.fullscreenElement) await document.exitFullscreen(); return true;")
        checks["v10_youtube_fullscreen_overlay"] = True
    else:
        checks["v10_youtube_fullscreen_overlay"] = False
    shadow_button(driver, "youtube-toolbar", {"Restore original", "恢复原文"})
    base.wait_until(lambda: not driver.find_elements(By.CSS_SELECTOR, '[data-transstack-overlay="youtube-toolbar"]'),
                    label="youtube restore")
    checks["v10_youtube_restore_keeps_original_caption"] = "Deliberate slow fixture" in driver.find_element(By.ID, "cue-one").text
    driver.close()
    switch(driver, popup_handle)
    return checks


def check_settings_and_wizard(driver: Any, popup_handle: str, site_handle: str, url: str) -> dict[str, bool]:
    checks: dict[str, bool] = {}
    switch(driver, popup_handle)
    before = set(driver.window_handles)
    rpc_popup(driver, {"type": "openRuleWizard"}, url)
    options_handle = base.wait_until(
        lambda: next((handle for handle in driver.window_handles if handle not in before), None),
        label="rule wizard options tab",
    )
    switch(driver, options_handle)
    base.wait_until(lambda: driver.find_elements(By.ID, "modifier-click") and
                    len(driver.find_elements(By.CSS_SELECTOR, "#modifier-click option")) == 5,
                    label="V10 options controls")
    checks["v10_settings_has_modifier_and_five_platforms"] = len(
        driver.find_elements(By.CSS_SELECTOR, "#platform-settings .platform-setting-row")
    ) == 5
    checks["v10_settings_has_code_and_quote_skip_options"] = (
        len(driver.find_elements(By.CSS_SELECTOR, '#platform-settings [data-field="skipCode"]')) == 5
        and len(driver.find_elements(By.CSS_SELECTOR, '#platform-settings [data-field="skipQuotes"]')) == 1
    )
    settings_text = driver.find_element(By.TAG_NAME, "body").text
    checks["v10_settings_discloses_model_and_personal_data"] = (
        ("model provider" in settings_text or "模型服务" in settings_text)
        and ("personal information" in settings_text or "个人信息" in settings_text)
    )
    base.wait_until(lambda: driver.find_element(By.ID, "rule-wizard").is_displayed(), label="rule wizard target")
    checks["v10_rule_wizard_targets_current_page"] = "v10-rules.html" in driver.find_element(By.ID, "rule-target").text
    driver.find_element(By.ID, "rule-pick").click()
    switch(driver, site_handle)
    picker = base.overlay_host(driver, "rule-picker")
    target = driver.find_element(By.ID, "rule-body")
    ActionChains(driver).move_to_element(target).click().perform()
    base.wait_until(lambda: picker.get_attribute("data-preview-state") == "locked", label="rule picker locked")
    shadow_button(driver, "rule-picker", {"Use this region", "保存此区域"})
    switch(driver, options_handle)
    base.wait_until(lambda: bool(driver.find_element(By.ID, "rule-selector").get_attribute("value")),
                    label="rule selector filled")
    driver.find_element(By.ID, "rule-new").click()
    base.wait_until(lambda: driver.find_element(By.ID, "rule-editor").is_displayed(), label="rule editor opened")
    checks["v10_rule_wizard_preview_and_save_form"] = "#rule-body" in driver.find_element(By.ID, "rule-selector").get_attribute("value")
    driver.close()
    switch(driver, popup_handle)
    return checks


def check_disconnect_cleanup(driver: Any, popup_handle: str) -> dict[str, bool]:
    checks: dict[str, bool] = {}
    switch(driver, popup_handle)
    general = rpc_extension(driver, {"type": "generalSnapshot"})
    original = dict(general["platforms"]["x"])
    general["platforms"]["x"] = {
        **original, "enabled": True, "includeReplies": False, "maxItems": 60, "maxCharacters": 12_000,
    }
    rpc_extension(driver, {"type": "saveGeneral", "general": general})
    url = f"{base.ORIGIN}/__fixtures/v10-x.html"
    base.clear_trace()
    handle = open_site(driver, url)
    rpc_popup(driver, {"type": "startPlatform", "view": "visible", "confirmed": True}, url)
    switch(driver, handle)
    base.wait_until(lambda: batch_count() >= 1, timeout=8, label="cleanup slow batch")
    rpc_extension(driver, {"type": "disconnect"})
    switch(driver, handle)
    base.wait_until(
        lambda: not driver.find_elements(By.CSS_SELECTOR, '[data-transstack-overlay="platform-toolbar"], '
                                           '[data-transstack-overlay="platform-item"]'),
        timeout=8, label="disconnect restores page",
    )
    stopped = batch_count()
    time.sleep(2.4)
    checks["v10_disconnect_stops_and_restores"] = batch_count() == stopped
    snapshot = rpc_extension(driver, {"type": "snapshot"})
    checks["v10_disconnect_clears_account_state"] = (
        snapshot.get("paired") is False and snapshot.get("sitePreferences", {}) == {} and snapshot.get("rules", []) == []
    )
    switch(driver, handle)
    driver.close()
    return checks


def accept(browser: str) -> dict[str, Any]:
    driver, extension_base, launch_mode = base.launch(browser)
    checks: dict[str, bool] = {}
    try:
        for handle in base.guide_tabs(driver, extension_base):
            switch(driver, handle)
            driver.close()
        switch(driver, driver.window_handles[0])
        options_handle = driver.current_window_handle
        open_options(driver, extension_base, browser)
        site_handle = base.pair(driver, options_handle)
        popup_handle = base.open_popup(driver, extension_base)

        switch(driver, popup_handle)
        general = rpc_extension(driver, {"type": "generalSnapshot"})
        general["platforms"]["x"]["includeReplies"] = False
        rpc_extension(driver, {"type": "saveGeneral", "general": general})

        modifier_handle = open_site(driver, f"{base.ORIGIN}/__fixtures/v10-modifier.html")
        checks.update(check_modifier(driver, modifier_handle, popup_handle,
                                     f"{base.ORIGIN}/__fixtures/v10-modifier.html"))
        driver.close()
        checks.update(check_platforms(driver, popup_handle))
        checks.update(check_platform_dedup_and_edits(driver, popup_handle))
        checks.update(check_platform_confirm_and_limits(driver, popup_handle))
        checks.update(check_platform_image_ocr(driver, popup_handle))
        checks.update(check_rules(driver, popup_handle))
        checks.update(check_languages(driver, popup_handle))
        checks.update(check_youtube(driver, popup_handle))

        wizard_handle = open_site(driver, f"{base.ORIGIN}/__fixtures/v10-rules.html")
        checks.update(check_settings_and_wizard(driver, popup_handle, wizard_handle,
                                                f"{base.ORIGIN}/__fixtures/v10-rules.html"))
        if wizard_handle in driver.window_handles:
            switch(driver, wizard_handle)
            driver.close()
        checks.update(check_disconnect_cleanup(driver, popup_handle))

        return {
            "browser": browser,
            "browserVersion": driver.capabilities.get("browserVersion"),
            "launchMode": launch_mode,
            "fixtureOnly": True,
            "liveSitesVerified": False,
            "checks": checks,
            "passed": all(checks.values()),
        }
    except Exception:
        error = {"browser": browser, "fixtureOnly": True, "liveSitesVerified": False,
                 "checks": checks, "passed": False}
        raise RuntimeError(json.dumps(error, ensure_ascii=False))
    finally:
        driver.quit()


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--browser", action="append", choices=["chrome", "edge", "firefox"], required=True)
    parser.add_argument("--origin", default="http://localhost:8687")
    parser.add_argument("--artifacts", type=Path, default=Path("artifacts/extension-v10-acceptance"))
    parser.add_argument("--report", type=Path)
    args = parser.parse_args()
    base.configure(SimpleNamespace(channel="dev", origin=args.origin, artifacts=args.artifacts))
    results = []
    for browser in args.browser:
        results.append(accept(browser))
    report = args.report or (args.artifacts / "v10-browser-acceptance.json")
    report.parent.mkdir(parents=True, exist_ok=True)
    report.write_text(json.dumps(results, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(results, ensure_ascii=False, indent=2))
    if not all(item["passed"] for item in results):
        raise SystemExit(1)


if __name__ == "__main__":
    main()
