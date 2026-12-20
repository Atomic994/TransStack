"""Real-browser acceptance for the unpacked candidate extension.

Usage (from the repository root, with the preview fixture server and dist build ready):
  python -m pip install --user selenium==4.38.0 pyautogui==0.9.54
  python tests/browser/extension_acceptance.py --browser chrome --browser edge --browser firefox

The script launches installed Chrome, Microsoft Edge and Firefox. Chromium loads the candidate
using WebDriver BiDi. Firefox uses a temporary add-on through geckodriver. Reports and screenshots
are written under artifacts/extension-acceptance by default.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import ssl
import time
import traceback
import urllib.request
from urllib.parse import urlsplit
from pathlib import Path
from typing import Any, Callable

import pyautogui
from selenium import webdriver
from selenium.common.exceptions import NoSuchShadowRootException, StaleElementReferenceException
from selenium.webdriver.common.action_chains import ActionChains
from selenium.webdriver.common.actions.action_builder import ActionBuilder
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.edge.options import Options as EdgeOptions
from selenium.webdriver.firefox.options import Options as FirefoxOptions
from selenium.webdriver.firefox.service import Service as FirefoxService
from selenium.webdriver.chrome.options import Options as ChromeOptions
from selenium.webdriver.support.ui import Select


ROOT = Path(__file__).resolve().parents[2]
EXTENSION_VERSION = json.loads((ROOT / "extension" / "version.json").read_text(encoding="utf-8"))["version"]
CHANNEL = "dev"
ORIGIN = "http://localhost:8687"
TRACE = ORIGIN + "/__fixtures/extension-requests"
ARTIFACTS = ROOT / "artifacts" / "extension-acceptance"
SHOTS = ARTIFACTS / "screenshots"
CHROME_BINARY = Path("chrome.exe")
FIREFOX_BINARY = Path("firefox.exe")
EDGE_BINARY = Path("msedge.exe")
GECKODRIVER = Path("geckodriver.exe")
HELP = ORIGIN + "/__fixtures/help.html"
V8_PAGE = ORIGIN + "/__fixtures/v8.html"
FLOW_PAGE = ORIGIN + "/__fixtures/flow.html"
REGION_PAGE = ORIGIN + "/__fixtures/region.html"
STRESS_PAGE = ORIGIN + "/__fixtures/stress.html"
BUILD_ROOT = ROOT / "dist-extensions"
SSL_CONTEXT = ssl._create_unverified_context()
EXTENSION_PAGE: str | None = None


def find_binary(env_name: str, candidates: list[Path], pattern: str = "", prefer_cache: bool = False) -> Path:
    override = os.environ.get(env_name)
    if override:
        return Path(override)
    if prefer_cache and pattern:
        found = find_cached_binary(pattern)
        if found:
            return found
    for candidate in candidates:
        if candidate.exists():
            return candidate
    if pattern:
        found = find_cached_binary(pattern)
        if found:
            return found
    return candidates[0]


def find_cached_binary(pattern: str) -> Path | None:
    for root in [Path.home() / ".cache" / "selenium", Path.home() / "Library" / "Caches" / "selenium"]:
        if not root.exists():
            continue
        for candidate in sorted(root.rglob(pattern), reverse=True):
            if candidate.is_file():
                return candidate
    return None


def configure(args: argparse.Namespace) -> None:
    global CHANNEL, ORIGIN, TRACE, ARTIFACTS, SHOTS, HELP, V8_PAGE, FLOW_PAGE, REGION_PAGE, STRESS_PAGE, BUILD_ROOT
    global CHROME_BINARY, FIREFOX_BINARY, EDGE_BINARY, GECKODRIVER
    CHANNEL = args.channel
    ORIGIN = args.origin or ("http://localhost:8687" if CHANNEL == "dev" else "https://localhost:8688")
    TRACE = ORIGIN + "/__fixtures/extension-requests"
    ARTIFACTS = (args.artifacts or (ROOT / "artifacts" / "extension-acceptance")).resolve()
    SHOTS = ARTIFACTS / "screenshots"
    HELP = ORIGIN + "/__fixtures/help.html"
    V8_PAGE = ORIGIN + "/__fixtures/v8.html"
    FLOW_PAGE = ORIGIN + "/__fixtures/flow.html"
    REGION_PAGE = ORIGIN + "/__fixtures/region.html"
    STRESS_PAGE = ORIGIN + "/__fixtures/stress.html"
    BUILD_ROOT = ROOT / "dist-extensions" / ("dev" if CHANNEL == "dev" else "")
    CHROME_BINARY = find_binary("TRANSSTACK_CHROME_FOR_TESTING", [
        Path(r"C:\Program Files\Google\Chrome\Application\chrome.exe"),
        Path(r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe"),
        Path("/usr/bin/google-chrome"), Path("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"),
    ], "chrome.exe")
    EDGE_BINARY = find_binary("TRANSSTACK_EDGE", [
        Path(r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"),
        Path(r"C:\Program Files\Microsoft\Edge\Application\msedge.exe"),
        Path("/usr/bin/microsoft-edge"), Path("/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"),
    ], "msedge.exe")
    FIREFOX_BINARY = find_binary("TRANSSTACK_FIREFOX", [
        Path(r"C:\Program Files\Mozilla Firefox\firefox.exe"),
        Path(r"C:\Program Files (x86)\Mozilla Firefox\firefox.exe"),
        Path("/usr/bin/firefox"), Path("/Applications/Firefox.app/Contents/MacOS/firefox"),
    ])
    GECKODRIVER = find_binary("TRANSSTACK_GECKODRIVER", [
        Path(r"C:\Program Files\geckodriver.exe"), Path("/usr/local/bin/geckodriver"), Path("/usr/bin/geckodriver"),
    ], "geckodriver.exe")


def wait_until(read: Callable[[], Any], timeout: float = 15, interval: float = 0.2, label: str = "condition") -> Any:
    deadline = time.time() + timeout
    last: Any = None
    while time.time() < deadline:
        try:
            last = read()
            if last:
                return last
        except Exception as error:  # Page transitions can briefly invalidate a read.
            last = error
        time.sleep(interval)
    raise AssertionError(f"Timed out waiting for {label}: {last!r}")


def trace() -> list[dict[str, Any]]:
    url = TRACE.replace("//localhost", "//127.0.0.1")
    with urllib.request.urlopen(f"{url}?t={time.time()}", timeout=5, context=SSL_CONTEXT) as response:
        return json.load(response)


def clear_trace() -> None:
    url = TRACE.replace("//localhost", "//127.0.0.1")
    request = urllib.request.Request(url, method="DELETE")
    with urllib.request.urlopen(request, timeout=5, context=SSL_CONTEXT):
        pass


def click_text(driver: webdriver.Remote, names: list[str]) -> None:
    escaped = " or ".join(
        f"contains(normalize-space(.), {json.dumps(name, ensure_ascii=False)})" for name in names
    )
    clickable = f"//button[{escaped}] | //a[{escaped}]"
    element = wait_until(lambda: next((item for item in driver.find_elements(By.XPATH, clickable) if item.is_displayed()), None),
                         label=" / ".join(names))
    element.click()


def press_chord(driver: webdriver.Remote, chord: tuple[str, ...]) -> None:
    special = {"ctrl": Keys.CONTROL, "alt": Keys.ALT, "shift": Keys.SHIFT}
    actions = ActionChains(driver)
    for part in chord[:-1]:
        actions.key_down(special[part])
    actions.send_keys(chord[-1])
    for part in reversed(chord[:-1]):
        actions.key_up(special[part])
    actions.perform()


def async_script(driver: webdriver.Remote, script: str, *args: Any) -> Any:
    return driver.execute_async_script(
        "const done = arguments[arguments.length - 1];"
        "const args = Array.prototype.slice.call(arguments, 0, -1);"
        "(async () => {" + script + "})().then(value => done({ok:true,value}), error => done({ok:false,error:String(error)}));",
        *args,
    )


def popup_message(driver: webdriver.Remote, message: dict[str, Any], site: str = HELP) -> Any:
    result = async_script(
        driver,
        """
        const api = globalThis.browser || globalThis.chrome;
        const tabs = await api.tabs.query({});
        const tab = tabs.find(item => item.url && item.url.startsWith(args[0]));
        if (!tab) throw new Error("site tab missing");
        await api.tabs.update(tab.id, {active:true});
        await new Promise(resolve => setTimeout(resolve, 150));
        const [active] = await api.tabs.query({active:true,currentWindow:true});
        const permissions = api.permissions?.getAll ? await api.permissions.getAll() : {};
        const reply = await api.runtime.sendMessage(args[1]);
        if (!reply || !reply.ok) {
          let inject;
          try {
            await api.scripting.executeScript({target:{tabId:active.id,frameIds:[0]},files:["content.js"]});
            inject = "ok";
          } catch (error) { inject = String(error); }
          throw new Error((reply && reply.code || "message failed") + " active=" + JSON.stringify(active) +
            " permissions=" + JSON.stringify(permissions) + " directInject=" + inject);
        }
        return reply.value;
        """,
        site, message,
    )
    if not result["ok"]:
        raise AssertionError(result["error"])
    return result["value"]


def popup_rpc(driver: webdriver.Remote, message: dict[str, Any]) -> dict[str, Any]:
    result = async_script(
        driver,
        """
        const api=globalThis.browser || globalThis.chrome;
        const reply=await api.runtime.sendMessage(args[0]);
        if (!reply || !reply.ok) throw new Error(reply && reply.code || "message failed");
        return reply.value;
        """,
        message,
    )
    if not result["ok"]:
        raise AssertionError(result["error"])
    return result["value"]


def permission_prompt(browser: str) -> None:
    time.sleep(1)
    screenshot = pyautogui.screenshot()
    # Coordinates below were measured on the 1920x975 preview of this 2348x1246 desktop.
    point = (726, 247) if browser == "chrome" else (1090, 202)
    pyautogui.click(round(point[0] * screenshot.width / 1920), round(point[1] * screenshot.height / 975))


def launch(browser: str) -> tuple[webdriver.Remote, str, str]:
    if browser in ("chrome", "edge"):
        edge = browser == "edge"
        binary = EDGE_BINARY if edge else CHROME_BINARY
        if not binary.exists():
            raise FileNotFoundError(f"Browser is missing: {binary}")
        store = "microsoft-edge" if edge else "chrome-web-store"
        extension = BUILD_ROOT / "candidates" / store / "extension"
        options = EdgeOptions() if edge else ChromeOptions()
        options.binary_location = str(binary)
        options.enable_bidi = True
        options.enable_webextensions = True
        options.add_experimental_option("enableExtensionTargets", True)
        options.add_argument("--no-first-run")
        options.add_argument("--window-position=0,0")
        options.add_argument("--window-size=1200,850")
        options.add_argument("--lang=en-US")
        options.add_argument("--ignore-certificate-errors")
        options.set_capability("acceptInsecureCerts", True)
        options.set_capability("unhandledPromptBehavior", "ignore")
        driver = webdriver.Edge(options=options) if edge else webdriver.Chrome(options=options)
        try:
            extension_id = driver.webextension.install(path=str(extension))["extension"]
            if edge:
                driver.get("edge://extensions/")
                assign_edge_shortcut(driver, extension_id, "translate-paragraph", "Ctrl+Shift+5")
            else:
                assign_chromium_shortcut(driver, "chrome://extensions/shortcuts", "翻译指针", "p")
            return driver, f"chrome-extension://{extension_id}", "unpacked candidate via WebDriver BiDi"
        except Exception:
            driver.quit()
            raise

    if browser == "firefox":
        if not FIREFOX_BINARY.exists() or not GECKODRIVER.exists():
            raise FileNotFoundError("Firefox or geckodriver is missing")
        options = FirefoxOptions()
        options.binary_location = str(FIREFOX_BINARY)
        options.add_argument("--width=1200")
        options.add_argument("--height=850")
        options.set_preference("intl.locale.requested", "en-US")
        options.set_preference("intl.accept_languages", "en-US,en")
        options.set_preference("network.stricttransportsecurity.preloadlist", False)
        options.set_capability("acceptInsecureCerts", True)
        options.set_capability("unhandledPromptBehavior", "ignore")
        service = FirefoxService(str(GECKODRIVER), service_args=["--allow-system-access"]) if GECKODRIVER.exists() \
            else FirefoxService(service_args=["--allow-system-access"])
        driver = webdriver.Firefox(options=options, service=service)
        addon_id = driver.install_addon(str(BUILD_ROOT / "candidates" / "firefox-amo" / "extension"), temporary=True)
        time.sleep(1.2)
        profile = Path(driver.capabilities["moz:profile"])
        preferences = (profile / "prefs.js").read_text(encoding="utf-8")
        line = next(item for item in preferences.splitlines() if item.startswith('user_pref("extensions.webextensions.uuids"'))
        raw = line.split(", ", 1)[1].rsplit(");", 1)[0]
        extension_id = json.loads(json.loads(raw))[addon_id]
        return driver, f"moz-extension://{extension_id}", "temporary add-on via geckodriver"

    raise ValueError(f"Unsupported browser {browser}")


def assign_chromium_shortcut(driver: webdriver.Remote, url: str, command_text: str, key: str) -> None:
    original = driver.current_window_handle
    driver.switch_to.new_window("tab")
    driver.get(url)
    clicked = wait_until(
        lambda: driver.execute_script(
            """
            const manager = document.querySelector("extensions-manager");
            const page = manager?.shadowRoot?.querySelector("extensions-keyboard-shortcuts");
            const root = page?.shadowRoot;
            if (!root) return false;
            const entry = [...root.querySelectorAll(".command-entry")].find(
              item => item.querySelector(".command-name")?.textContent.includes(arguments[0]));
            const host = entry?.querySelector("cr-shortcut-input");
            const edit = host?.shadowRoot?.getElementById("edit");
            if (!edit) return false;
            edit.click();
            return true;
            """,
            command_text,
        ),
        label="extension shortcut editor",
    )
    if not clicked:
        raise AssertionError("Could not open extension shortcut editor")
    time.sleep(0.3)
    ActionChains(driver).key_down(Keys.ALT).key_down(Keys.SHIFT).send_keys(key) \
        .key_up(Keys.SHIFT).key_up(Keys.ALT).perform()
    wait_until(
        lambda: driver.execute_script(
            """
            const manager = document.querySelector("extensions-manager");
            const page = manager?.shadowRoot?.querySelector("extensions-keyboard-shortcuts");
            const root = page?.shadowRoot;
            if (!root) return false;
            const entry = [...root.querySelectorAll(".command-entry")].find(
              item => item.querySelector(".command-name")?.textContent.includes(arguments[0]));
            const host = entry?.querySelector("cr-shortcut-input");
            const input = host?.shadowRoot?.getElementById("input")?.shadowRoot?.querySelector("input");
            return Boolean(input?.value);
            """,
            command_text,
        ),
        label="extension shortcut assignment",
    )
    driver.close()
    driver.switch_to.window(original)


def assign_edge_shortcut(driver: webdriver.Remote, extension_id: str, command_name: str, keybinding: str) -> None:
    result = async_script(
        driver,
        """
        const [extensionId, commandName, keybinding] = args;
        const call = (method, payload) => new Promise((resolve, reject) => {
          try {
            const maybe = chrome.developerPrivate[method](payload, value => resolve(value));
            if (maybe && maybe.then) maybe.then(resolve, reject);
          } catch (error) { reject(error); }
        });
        await call("updateExtensionCommand", {extensionId, commandName, keybinding});
        const info = await call("getExtensionsInfo", {includeDisabled: true, includeTerminated: true});
        const extension = info.find(item => item.id === extensionId);
        const command = extension?.commands?.find(item => item.name === commandName);
        if (!command || String(command.keybinding).toUpperCase() !== keybinding.toUpperCase()) {
          throw new Error("Edge shortcut did not bind: " + JSON.stringify(command));
        }
        return command.keybinding;
        """,
        extension_id,
        command_name,
        keybinding,
    )
    if not result["ok"]:
        raise AssertionError(result["error"])


def grant_runtime_host(driver: webdriver.Remote, base: str, browser: str) -> None:
    if browser == "firefox":
        driver.set_context("chrome")
        driver.execute_script("Services.prefs.setBoolPref('extensions.webextOptionalPermissionPrompts', false);")
        driver.set_context("content")
        return
    extension_id = base.rsplit("/", 1)[-1]
    scheme = urlsplit(ORIGIN).scheme
    original = driver.current_window_handle
    driver.switch_to.new_window("tab")
    driver.get("edge://extensions/" if browser == "edge" else "chrome://extensions/")
    wait_until(lambda: driver.execute_script("return typeof chrome !== 'undefined' && Boolean(chrome.developerPrivate)"),
               label="developerPrivate page")
    result = async_script(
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
    driver.switch_to.window(original)


def open_options(driver: webdriver.Remote, base: str, browser: str) -> None:
    grant_runtime_host(driver, base, browser)
    driver.get(base + "/options.html")
    origin = wait_until(lambda: driver.find_element(By.ID, "origin") if driver.find_elements(By.ID, "origin") else None)
    origin.send_keys(ORIGIN)
    driver.find_element(By.ID, "save").click()
    wait_until(
        lambda: driver.find_element(By.ID, "note").text or driver.find_element(By.ID, "error").text,
        label="host permission result",
    )
    if driver.find_element(By.ID, "error").text:
        raise AssertionError("Host permission was not granted: " + driver.find_element(By.ID, "error").text)


def pair(driver: webdriver.Remote, origin_handle: str) -> str:
    driver.find_element(By.ID, "start").click()
    def pending() -> dict[str, Any] | None:
        state = popup_rpc(driver, {"type": "snapshot"})
        if state.get("pair"):
            return state["pair"]
        error = driver.find_element(By.ID, "error").text
        if error:
            raise AssertionError(f"Pairing request failed: {error}")
        return None
    pairing = wait_until(pending, label="pending pairing challenge")
    approval_url = ORIGIN + "/extensions#pair=" + pairing["id"]
    def approval_origin() -> str | None:
        for handle in driver.window_handles:
            if handle == origin_handle:
                continue
            driver.switch_to.window(handle)
            if driver.current_url.startswith(ORIGIN):
                return handle
        return None
    site = wait_until(approval_origin, label="approval origin")
    login = async_script(
        driver,
        """
        const response = await fetch("/api/auth/login", {
          method:"POST", headers:{"Content-Type":"application/json"},
          body:JSON.stringify({username:"admin",password:"password"})
        });
        return {status:response.status, body:await response.text()};
        """,
    )
    if not login["ok"] or login["value"]["status"] != 200:
        raise AssertionError(f"Browser login failed: {login}")
    driver.get(approval_url)
    wait_until(lambda: ORIGIN + "/extensions" in driver.current_url, label="authenticated approval page")
    click_text(driver, ["Approve extension", "授权配对"])
    wait_until(lambda: "Approved" in driver.page_source or "已授权" in driver.page_source, label="pairing approval")
    driver.switch_to.window(origin_handle)
    finish = wait_until(lambda: driver.find_element(By.ID, "finish") if driver.find_element(By.ID, "finish").is_displayed() else None)
    finish.click()
    wait_until(lambda: driver.find_element(By.ID, "settings").is_displayed(), label="completed pairing")
    return site


def open_popup(driver: webdriver.Remote, base: str, expect_models: bool = True) -> str:
    global EXTENSION_PAGE
    driver.switch_to.new_window("tab")
    handle = driver.current_window_handle
    EXTENSION_PAGE = handle
    driver.get(base + "/popup.html")
    wait_until(lambda: driver.find_element(By.ID, "quick-text") if driver.find_elements(By.ID, "quick-text") else None)
    if expect_models:
        wait_until(lambda: len(driver.find_elements(By.CSS_SELECTOR, "#quick-model option")) > 1, label="extension model list")
    return handle


def scan_overlay(driver: webdriver.Remote, kind: str) -> dict[str, int]:
    return driver.execute_script(
        """
        const host = document.querySelector('[data-transstack-overlay="' + arguments[0] + '"]');
        if (!host) return null;
        let minX=innerWidth, minY=innerHeight, maxX=-1, maxY=-1;
        const startX = arguments[0] === 'article-toolbar' ? Math.max(0, innerWidth - 480) : 0;
        const startY = arguments[0] === 'article-toolbar' ? Math.max(0, innerHeight - 480) : 0;
        for (let y=startY; y<innerHeight; y+=2) for (let x=startX; x<innerWidth; x+=2) {
          const hit=document.elementFromPoint(x,y);
          if (hit === host) { minX=Math.min(minX,x); maxX=Math.max(maxX,x); minY=Math.min(minY,y); maxY=Math.max(maxY,y); }
        }
        return maxX < 0 ? null : {x:minX,y:minY,width:maxX-minX+1,height:maxY-minY+1};
        """,
        kind,
    )


def click_viewport(driver: webdriver.Remote, x: float, y: float) -> None:
    marker_id = "__transstack_click_target"
    driver.execute_script(
        """
        document.getElementById(arguments[0])?.remove();
        const marker=document.createElement('i'); marker.id=arguments[0];
        marker.style.cssText='position:fixed;z-index:2147483646;pointer-events:none;width:1px;height:1px;left:'+
          (arguments[1]-.5)+'px;top:'+(arguments[2]-.5)+'px';
        document.documentElement.append(marker);
        """,
        marker_id, x, y,
    )
    marker = driver.find_element(By.ID, marker_id)
    ActionChains(driver).move_to_element(marker).click().perform()
    driver.execute_script("document.getElementById(arguments[0])?.remove()", marker_id)


def select_word(driver: webdriver.Remote, word: str = "Bestellung") -> None:
    select_word_in(driver, "article", word)


def select_word_in(driver: webdriver.Remote, selector: str, word: str = "Bestellung") -> None:
    driver.execute_script(
        """
        const paragraph=document.querySelector(arguments[1]);
        let found;
        const walker=document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT);
        for (let node=walker.nextNode(); node; node=walker.nextNode()) {
          const at=node.data.indexOf(arguments[0]);
          if (at>=0) { const range=document.createRange(); range.setStart(node,at); range.setEnd(node,at+arguments[0].length);
            const selection=getSelection(); selection.removeAllRanges(); selection.addRange(range); found=true; break; }
        }
        if (!found) throw new Error('word missing; url=' + location.href + '; sample=' + paragraph?.textContent);
        """,
        word, selector,
    )
    wait_until(lambda: len(driver.find_elements(By.CSS_SELECTOR, '[data-transstack-overlay="selection-tools"]')) == 1,
               label="local selection button")


def click_selection_tool(driver: webdriver.Remote, lookup: bool, before: int) -> None:
    names = {"Look up", "查词"} if lookup else {"Translate selection", "翻译选区"}
    for _ in range(3):
        try:
            root = overlay_host(driver, "selection-tools").shadow_root
            control = next((button for button in root.find_elements(By.CSS_SELECTOR, "button")
                            if button.text in names and button.is_enabled()), None)
            if control is None:
                break
            control.click()
            wait_until(lambda: len(trace()) > before, timeout=6, label="selection toolbar request")
            return
        except NoSuchShadowRootException:
            break
        except StaleElementReferenceException:
            if len(trace()) > before:
                return
    bounds = wait_until(lambda: scan_overlay(driver, "selection-tools"), label="selection toolbar bounds")
    offsets = [bounds["width"] - 18, bounds["width"] - 28, bounds["width"] - 38] if lookup else [12, 22, 32, 42]
    for offset in offsets:
        click_viewport(driver, bounds["x"] + offset, bounds["y"] + bounds["height"] / 2)
        time.sleep(0.45)
        if len(trace()) > before:
            return
    raise AssertionError("Selection toolbar click did not send the expected request")


def click_article_mode(driver: webdriver.Remote, name: str, probe: str = "#sample") -> None:
    bounds = wait_until(lambda: scan_overlay(driver, "article-toolbar"), label="article toolbar bounds")
    guesses = {
        "original": [(55, 84), (65, 76), (45, 92), (75, 84), (35, 68), (95, 100)],
        "bilingual": [(145, 84), (135, 76), (155, 92), (165, 68), (125, 100)],
        "translation": [(250, 84), (240, 76), (260, 92), (225, 68), (275, 100)],
    }[name]

    def changed() -> bool:
        return bool(driver.execute_script(
            """
            const source=document.getElementById('sample');
            const visible=Array.from(document.querySelectorAll('[data-transstack-overlay="article-translation"]'))
              .filter(host => host.getBoundingClientRect().height > 0).length;
            if (arguments[0] === 'original') return visible === 0;
            if (arguments[0] === 'translation') {
              if (arguments[1] === '#block-a') {
                const hidden=getComputedStyle(document.getElementById('block-a')).display === 'none';
                const interactive=document.getElementById('interactive');
                return hidden && getComputedStyle(interactive).display !== 'none' && visible > 0;
              }
              return getComputedStyle(source).display === 'none' && visible > 0;
            }
            const target=document.querySelector(arguments[1]);
            return target && getComputedStyle(target).display !== 'none' && visible > 0 &&
              getComputedStyle(target).color !== 'rgba(0, 0, 0, 0)';
            """,
            name, probe,
        ))

    for x, y in guesses:
        click_viewport(driver, bounds["x"] + x, bounds["y"] + y)
        time.sleep(0.25)
        if changed():
            return
    state = driver.execute_script(
        "return Array.from(document.querySelectorAll('[data-transstack-overlay=\"article-translation\"]')).slice(0,3)"
        ".map(host => ({mode:host.dataset.mode,height:host.getBoundingClientRect().height}))"
    )
    raise AssertionError(f"Could not activate article mode {name}; bounds={bounds}; state={state}")


def overlay_host(driver: webdriver.Remote, kind: str) -> Any:
    selector = f'[data-transstack-overlay="{kind}"]'
    return wait_until(
        lambda: driver.find_element(By.CSS_SELECTOR, selector)
        if driver.find_elements(By.CSS_SELECTOR, selector) else None,
        label=f"{kind} overlay",
    )


def overlay_controls(driver: webdriver.Remote, kind: str) -> list[dict[str, Any]]:
    host = overlay_host(driver, kind)
    return json.loads(host.get_attribute("data-controls") or "[]")


def click_overlay_control(driver: webdriver.Remote, kind: str, key: str) -> None:
    def read_control() -> dict[str, Any] | None:
        return next(
            (item for item in overlay_controls(driver, kind)
             if item.get("key") == key and not item.get("hidden") and not item.get("disabled")),
            None,
        )

    control = wait_until(read_control, label=f"{kind} {key} control")
    for _ in range(10):
        width, height = driver.execute_script("return [innerWidth, innerHeight]")
        bounds = wait_until(lambda: scan_overlay(driver, kind), label=f"{kind} scrollable bounds")
        inside_viewport = 40 <= control["x"] < width - 40 and 40 <= control["y"] < height - 40
        inside_host = (
            bounds["x"] + 6 <= control["x"] <= bounds["x"] + bounds["width"] - 6
            and bounds["y"] + 6 <= control["y"] <= bounds["y"] + bounds["height"] - 6
        )
        if inside_viewport and inside_host:
            break
        marker_id = "__transstack_scroll_target"
        driver.execute_script(
            """
            document.getElementById(arguments[0])?.remove();
            const marker=document.createElement('i'); marker.id=arguments[0];
            marker.style.cssText='position:fixed;z-index:2147483646;pointer-events:none;width:1px;height:1px;left:'+
              (arguments[1]-.5)+'px;top:'+(arguments[2]-.5)+'px';
            document.documentElement.append(marker);
            """,
            marker_id, bounds["x"] + bounds["width"] / 2, bounds["y"] + bounds["height"] / 2,
        )
        marker = driver.find_element(By.ID, marker_id)
        delta = 300 if control["y"] > bounds["y"] + bounds["height"] - 24 else -300
        wheel_builder = ActionBuilder(driver)
        wheel_builder.add_wheel_input("wheel").create_scroll(0, 0, 0, delta, 100, marker)
        wheel_builder.perform()
        driver.execute_script("document.getElementById(arguments[0])?.remove()", marker_id)
        time.sleep(0.3)
        control = wait_until(read_control, timeout=2, label=f"{kind} {key} control after scroll")
    else:
        raise AssertionError(f"{kind} {key} control stayed outside the viewport: {control!r}")
    click_viewport(driver, control["x"], control["y"])


def article_host(driver: webdriver.Remote) -> Any:
    return overlay_host(driver, "article-toolbar")


def article_phase(driver: webdriver.Remote) -> str:
    return article_host(driver).get_attribute("data-phase") or ""


def article_stats(driver: webdriver.Remote) -> dict[str, Any]:
    raw = article_host(driver).get_attribute("data-stats") or "{}"
    return json.loads(raw)


def wait_translation_for(driver: webdriver.Remote, selector: str, timeout: float = 15) -> Any:
    def found() -> Any:
        return driver.execute_script(
            """
            const source=document.querySelector(arguments[0]);
            const host=source?.nextElementSibling;
            return host?.matches('[data-transstack-overlay="article-translation"]') ? host : null;
            """,
            selector,
        )
    return wait_until(found, timeout=timeout, label=f"translation for {selector}")


def translation_text(driver: webdriver.Remote, selector: str, timeout: float = 15) -> str:
    wait_translation_for(driver, selector, timeout)
    site_url = driver.current_url
    output = wait_until(
        lambda: content_request(driver, {"from": "transstack", "type": "articleOutput", "selector": selector}, site_url),
        timeout=timeout,
        label=f"translation text for {selector}",
    )
    return str(output).strip()


def content_request(driver: webdriver.Remote, message: dict[str, Any], site_url: str) -> Any:
    if EXTENSION_PAGE is None:
        raise AssertionError("extension popup page has not been opened")
    current = driver.current_window_handle
    if current != EXTENSION_PAGE:
        driver.switch_to.window(EXTENSION_PAGE)
    try:
        result = async_script(
            driver,
            """
            const api = globalThis.browser || globalThis.chrome;
            const tabs = await api.tabs.query({});
            const normalized = url => (url || "").split("#")[0];
            const tab = tabs.find(item => normalized(item.url) === normalized(args[0])) ||
              tabs.find(item => item.url && item.url.startsWith(args[1]));
            if (!tab) throw new Error("site tab missing for content request");
            return await api.tabs.sendMessage(tab.id, args[2]);
            """,
            site_url, ORIGIN, message,
        )
        if not result["ok"]:
            raise AssertionError(result["error"])
        return result["value"]
    finally:
        if current in driver.window_handles and current != EXTENSION_PAGE:
            driver.switch_to.window(current)


def selection_host(driver: webdriver.Remote) -> Any:
    return overlay_host(driver, "selection")


def wait_selection_state(driver: webdriver.Remote, expected: str, timeout: float = 15) -> Any:
    return wait_until(
        lambda: (lambda host: host if host.get_attribute("data-state") == expected else None)(selection_host(driver)),
        timeout=timeout, label=f"selection state {expected}",
    )


def select_hidden_only(driver: webdriver.Remote) -> None:
    driver.execute_script(
        """
        const hidden=document.querySelector('#sample span[hidden]').firstChild;
        const range=document.createRange(); range.setStart(hidden,0); range.setEnd(hidden,hidden.data.length);
        const selection=getSelection(); selection.removeAllRanges(); selection.addRange(range);
        """
    )


def select_mixed_hidden(driver: webdriver.Remote) -> None:
    driver.execute_script(
        """
        const sample=document.querySelector('#sample');
        const hidden=sample.querySelector('span[hidden]').firstChild;
        const range=document.createRange(); range.setStart(sample.firstChild,0); range.setEnd(hidden,hidden.data.length);
        const selection=getSelection(); selection.removeAllRanges(); selection.addRange(range);
        """
    )
    wait_until(lambda: len(driver.find_elements(By.CSS_SELECTOR, '[data-transstack-overlay="selection-tools"]')) == 1,
               label="mixed hidden selection toolbar")


def demo_pdf(path: Path) -> None:
    stream = "BT /F1 22 Tf 50 760 Td (TransStack synthetic PDF) Tj ET\nBT /F1 18 Tf 50 720 Td (Text layer ready - no OCR needed) Tj ET"
    objects = [
        "<< /Type /Catalog /Pages 2 0 R >>",
        "<< /Type /Pages /Kids [4 0 R] /Count 1 >>",
        "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents 5 0 R >>",
        f"<< /Length {len(stream)} >>\nstream\n{stream}\nendstream",
    ]
    output = bytearray(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
    offsets = [0]
    for number, value in enumerate(objects, 1):
        offsets.append(len(output))
        output.extend(f"{number} 0 obj\n{value}\nendobj\n".encode())
    xref = len(output)
    output.extend(f"xref\n0 {len(objects) + 1}\n0000000000 65535 f \n".encode())
    for offset in offsets[1:]:
        output.extend(f"{offset:010d} 00000 n \n".encode())
    output.extend(f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode())
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(output)


def guide_tabs(driver: webdriver.Remote, base: str) -> list[str]:
    original = driver.current_window_handle
    found = []
    try:
        for handle in driver.window_handles:
            driver.switch_to.window(handle)
            if driver.current_url == base + "/welcome.html":
                found.append(handle)
    finally:
        driver.switch_to.window(original)
    return found


def accept(browser: str, screenshots: bool) -> dict[str, Any]:
    driver, base, launch_mode = launch(browser)
    checks: dict[str, bool] = {}
    metrics: dict[str, Any] = {}
    screenshots_saved: list[str] = []
    try:
        options_handle = driver.current_window_handle
        clear_trace()
        if CHANNEL == "production":
            guides = wait_until(lambda: guide_tabs(driver, base), label="welcome tab on install")
            checks["v9_first_install_one_welcome_tab"] = len(guides) == 1
            installed_urls = []
            for handle in driver.window_handles:
                driver.switch_to.window(handle)
                installed_urls.append(driver.current_url)
            checks["v9_install_only_local_pages"] = not any(url.startswith(("https://", "http://")) for url in installed_urls) and trace() == []
            driver.switch_to.window(guides[0])
            assert "installed" in driver.find_element(By.TAG_NAME, "h1").text.lower()
            driver.find_element(By.ID, "show-demo").click()
            driver.find_element(By.CSS_SELECTOR, '[data-mode="original"]').click()
            assert driver.find_element(By.CSS_SELECTOR, "[data-original]").is_displayed()
            assert not driver.find_element(By.CSS_SELECTOR, "[data-translation]").is_displayed()
            driver.find_element(By.CSS_SELECTOR, '[data-mode="translation"]').click()
            assert not driver.find_element(By.CSS_SELECTOR, "[data-original]").is_displayed()
            assert driver.find_element(By.CSS_SELECTOR, "[data-translation]").is_displayed()
            driver.find_element(By.CSS_SELECTOR, '[data-mode="bilingual"]').click()
            driver.find_element(By.ID, "word").click()
            checks["v9_prepaired_demo_and_lookup_make_no_model_calls"] = (
                driver.find_element(By.ID, "definition").is_displayed() and trace() == [] and not driver.find_element(By.ID, "completion").text
            )
            if screenshots:
                target = SHOTS / f"{browser}-{CHANNEL}-welcome.png"
                target.parent.mkdir(parents=True, exist_ok=True)
                driver.save_screenshot(str(target))
                screenshots_saved.append(str(target.relative_to(ROOT)).replace("\\", "/"))
            driver.find_element(By.ID, "skip").click()
            if options_handle == guides[0]:
                options_handle = next(handle for handle in driver.window_handles if handle != guides[0])
            driver.switch_to.window(options_handle)
            wait_until(lambda: not guide_tabs(driver, base), label="dismissed welcome")
        else:
            for handle in guide_tabs(driver, base):
                driver.switch_to.window(handle)
                driver.close()
            options_handle = driver.window_handles[0]
            driver.switch_to.window(options_handle)
        open_options(driver, base, browser)
        checks["host_permission_explicit"] = True
        site_handle = pair(driver, options_handle)
        device_id = popup_rpc(driver, {"type": "snapshot"})["deviceId"]
        checks["pairing_approved_and_redeemed"] = True

        if CHANNEL == "production":
            driver.find_element(By.ID, "open-guide").click()
            guide = wait_until(lambda: guide_tabs(driver, base), label="manually reopened welcome")[0]
            driver.switch_to.window(guide)
            wait_until(lambda: driver.find_element(By.ID, "try").is_displayed(), label="guide paired state")
            checks["v9_manual_guide_shows_account_without_claiming_translation"] = (
                "admin" in driver.find_element(By.ID, "connection").text and ORIGIN in driver.find_element(By.ID, "connection").text
                and not driver.find_element(By.ID, "completion").text
            )
            driver.find_element(By.ID, "try").click()
            demo = wait_until(lambda: next((handle for handle in driver.window_handles
                                            if handle not in [site_handle, guide, options_handle]), None), label="ordinary guide demo tab")
            driver.switch_to.window(demo)
            demo_url = ORIGIN + "/extension-demo.html"
            wait_until(lambda: driver.current_url == demo_url and driver.find_elements(By.CSS_SELECTOR, "article p"), label="synthetic demo article")
            checks["v9_real_example_open_sends_no_translation"] = trace() == []
            driver.switch_to.window(options_handle)
            popup_message(driver, {"type": "startArticle"}, demo_url)
            driver.switch_to.window(demo)
            wait_translation_for(driver, "article p")
            checks["v9_user_started_article_received_batch"] = any(item["path"].endswith("/batch") for item in trace())
            driver.switch_to.window(guide)
            driver.refresh()
            wait_until(lambda: driver.find_element(By.ID, "completion").text, label="confirmed guide translation")
            checks["v9_guide_marks_success_only_after_content_result"] = True
            driver.close()
            driver.switch_to.window(demo)
            driver.close()

        driver.switch_to.window(site_handle)
        driver.get(HELP)
        popup = open_popup(driver, base)

        clear_trace()
        popup_rpc(driver, {"type": "saveSitePreference", "origin": ORIGIN, "preference": {
            "targetLanguage": "zh-CN", "displayMode": "bilingual", "disableSelection": False,
        }})
        site_state = popup_message(driver, {"type": "tabStatus"}, HELP)
        driver.switch_to.window(popup)
        checks["site_preference_save_sends_nothing_and_keeps_selection_off"] = trace() == [] \
            and site_state.get("sitePreference", {}).get("targetLanguage") == "zh-CN" \
            and site_state.get("selectionEnabled") is False
        popup_rpc(driver, {"type": "saveSitePreference", "origin": ORIGIN, "preference": {
            "targetLanguage": "", "displayMode": "bilingual", "disableSelection": False,
        }})
        site_state = popup_message(driver, {"type": "tabStatus"}, HELP)
        driver.switch_to.window(popup)
        checks["site_preference_account_language_clears_override"] = trace() == [] \
            and "targetLanguage" not in site_state.get("sitePreference", {}) \
            and site_state.get("selectionEnabled") is False

        clear_trace()
        Select(driver.find_element(By.ID, "quick-target")).select_by_value("zh-CN")
        text = driver.find_element(By.ID, "quick-text")
        text.send_keys("Manual input fixture — explicit click only.")
        time.sleep(0.8)
        checks["manual_input_no_send_before_submit"] = trace() == []
        wait_until(lambda: not driver.find_element(By.ID, "quick-run").get_attribute("disabled"), label="enabled manual submit")
        driver.find_element(By.ID, "quick-run").click()
        quick_state = wait_until(
            lambda: (lambda value: value if value.get("status") != "running" and value.get("status") != "idle" else None)(
                popup_rpc(driver, {"type": "quickSnapshot"})),
            timeout=25, label="manual translation state",
        )
        if quick_state.get("status") != "done" or quick_state.get("result") != "你好，世界":
            raise AssertionError(f"Manual translation failed: {quick_state!r}; requests={trace()!r}")
        wait_until(lambda: driver.find_element(By.ID, "quick-output").text == "你好，世界", label="manual translation UI")
        requests = trace()
        checks["manual_input_sends_only_after_click"] = len(requests) == 1 and requests[0]["path"].endswith("/translate") \
            and requests[0]["body"]["text"].startswith("Manual input fixture")
        if screenshots:
            target = SHOTS / f"{browser}-{CHANNEL}-manual-input.png"
            target.parent.mkdir(parents=True, exist_ok=True)
            driver.save_screenshot(str(target))
            screenshots_saved.append(str(target.relative_to(ROOT)).replace("\\", "/"))

        driver.find_element(By.ID, "quick-clear").click()
        driver.find_element(By.ID, "quick-text").send_keys("Extension hold fixture — survives popup close.")
        driver.find_element(By.ID, "quick-run").click()
        wait_until(lambda: driver.find_element(By.ID, "quick-stop").is_displayed(), label="running manual job")
        held = len(trace())
        driver.close()
        driver.switch_to.window(site_handle)
        popup = open_popup(driver, base)
        wait_until(lambda: driver.find_element(By.ID, "quick-stop").is_displayed(), label="recovered running job")
        driver.find_element(By.ID, "quick-stop").click()
        wait_until(lambda: not driver.find_element(By.ID, "quick-stop").is_displayed(), label="stopped manual job")
        checks["manual_job_recovers_and_stops"] = len(trace()) == held

        driver.find_element(By.ID, "quick-clear").click()
        clear_trace()
        Select(driver.find_element(By.ID, "quick-source")).select_by_value("de")
        Select(driver.find_element(By.ID, "quick-target")).select_by_value("zh-CN")
        Select(driver.find_element(By.ID, "quick-target-second")).select_by_value("ja")
        driver.find_element(By.ID, "quick-text").send_keys("Second target fixture, explicit send only.")
        time.sleep(0.3)
        checks["second_target_waits_for_click"] = trace() == []
        wait_until(lambda: driver.find_element(By.ID, "quick-run").is_enabled(), label="second-target submit enabled")
        driver.find_element(By.ID, "quick-run").click()
        second_state = wait_until(
            lambda: (lambda value: value if value.get("status") == "done" and value.get("secondStatus") == "done" else None)(
                popup_rpc(driver, {"type": "quickSnapshot"})),
            timeout=20, label="second-target completion",
        )
        second_requests = trace()
        checks["second_target_runs_only_after_explicit_click"] = len(second_requests) == 2 \
            and [item["body"].get("targetLanguage") for item in second_requests] == ["zh-CN", "ja"] \
            and all(item["path"].endswith("/translate") for item in second_requests) \
            and second_state.get("result") == "你好，世界" and second_state.get("secondResult") == "你好，世界"
        wait_until(lambda: driver.find_element(By.ID, "quick-swap").is_enabled(), label="quick swap enabled")
        driver.find_element(By.ID, "quick-swap").click()
        time.sleep(0.25)
        checks["quick_swap_does_not_send"] = len(trace()) == 2 \
            and driver.find_element(By.ID, "quick-source").get_property("value") == "zh-CN" \
            and driver.find_element(By.ID, "quick-target").get_property("value") == "de"
        Select(driver.find_element(By.ID, "quick-recent")).select_by_value("de|zh-CN")
        time.sleep(0.25)
        checks["recent_language_pairs_restore_without_send"] = len(trace()) == 2 \
            and driver.find_element(By.ID, "quick-source").get_property("value") == "de" \
            and driver.find_element(By.ID, "quick-target").get_property("value") == "zh-CN"
        driver.find_element(By.ID, "quick-clear").click()

        enabled = popup_message(driver, {"type": "toggleSelectionTool"}, HELP)
        if not enabled.get("enabled"):
            raise AssertionError("Selection tool was not enabled")
        checks["selection_tool_explicitly_enabled"] = True
        driver.switch_to.window(site_handle)
        clear_trace()
        select_word(driver)
        time.sleep(0.8)
        checks["selection_button_alone_sends_nothing"] = trace() == []
        click_selection_tool(driver, False, 0)
        wait_until(lambda: driver.find_elements(By.CSS_SELECTOR, '[data-transstack-overlay="selection"]'), label="selection panel")
        first = trace()[0]["body"]
        checks["selection_click_sends_only_selected_text"] = first.get("text") == "Bestellung" and "contextText" not in first
        if screenshots:
            target = SHOTS / f"{browser}-{CHANNEL}-selection-translation.png"
            driver.save_screenshot(str(target))
            screenshots_saved.append(str(target.relative_to(ROOT)).replace("\\", "/"))
        driver.find_element(By.TAG_NAME, "body").send_keys(Keys.ESCAPE)
        wait_until(lambda: not driver.find_elements(By.CSS_SELECTOR, '[data-transstack-overlay="selection"]'), label="Esc close")

        before_hidden = len(trace())
        select_hidden_only(driver)
        time.sleep(0.5)
        after_hidden = trace()
        checks["pure_hidden_selection_sends_nothing"] = len(after_hidden) == before_hidden \
            and not driver.find_elements(By.CSS_SELECTOR, '[data-transstack-overlay="selection-tools"]')
        select_mixed_hidden(driver)
        click_selection_tool(driver, False, before_hidden)
        wait_until(lambda: len(trace()) > before_hidden, label="visible part of mixed selection")
        mixed_body = trace()[before_hidden]["body"]
        checks["mixed_hidden_selection_excludes_hidden_text"] = "HIDDEN" not in json.dumps(mixed_body, ensure_ascii=False) \
            and mixed_body.get("text", "").startswith("Guten Tag.")
        driver.find_element(By.TAG_NAME, "body").send_keys(Keys.ESCAPE)
        wait_until(lambda: not driver.find_elements(By.CSS_SELECTOR, '[data-transstack-overlay="selection"]'), label="mixed close")

        select_word(driver)
        before_lookup = len(trace())
        click_selection_tool(driver, True, before_lookup)
        wait_until(lambda: len(trace()) > before_lookup, label="dictionary request")
        dictionary = trace()[before_lookup]["body"]
        checks["lookup_omits_sentence_without_opt_in"] = dictionary.get("actionId") == "builtin-dictionary" \
            and dictionary.get("text") == "Bestellung" and "contextText" not in dictionary
        wait_selection_state(driver, "result")
        click_overlay_control(driver, "selection", "edit")
        time.sleep(0.3)
        ActionChains(driver).send_keys("Versand").perform()
        click_overlay_control(driver, "selection", "edit")
        wait_until(lambda: len(trace()) > before_lookup + 1
                   and selection_host(driver).get_attribute("data-state") == "result",
                   label="edited dictionary result")
        edited = trace()[before_lookup + 1]["body"]
        checks["lookup_edit_resends_only_after_click"] = edited.get("actionId") == "builtin-dictionary" \
            and edited.get("text") == "Versand" and "contextText" not in edited
        click_overlay_control(driver, "selection", "save")
        wait_until(lambda: trace() and trace()[-1]["path"].endswith("/vocabulary"), label="vocabulary save")
        saved = trace()[-1]["body"]
        checks["vocabulary_save_uses_confirmed_fields"] = saved.get("word") == "Versand" \
            and isinstance(saved.get("definition"), str) and "context" not in saved
        driver.find_element(By.TAG_NAME, "body").send_keys(Keys.ESCAPE)
        wait_until(lambda: not driver.find_elements(By.CSS_SELECTOR, '[data-transstack-overlay="selection"]'),
                   label="dictionary close")

        driver.switch_to.window(popup)
        driver.get(base + "/popup.html")
        clear_trace()
        popup_message(driver, {"type": "startArticle"}, HELP)
        driver.switch_to.window(site_handle)
        wait_until(lambda: len(driver.find_elements(By.CSS_SELECTOR, '[data-transstack-overlay="article-translation"]')) >= 1,
                   timeout=25, label="bilingual article")
        time.sleep(1)
        initial_hosts = len(driver.find_elements(By.CSS_SELECTOR, '[data-transstack-overlay="article-translation"]'))
        initial_batches = len(trace())
        batch_text = json.dumps(trace(), ensure_ascii=False)
        checks["article_filters_excluded_content"] = "NOT FOR TRANSLATION" not in batch_text and "Fixture" not in batch_text
        if screenshots:
            target = SHOTS / f"{browser}-{CHANNEL}-article-bilingual.png"
            driver.save_screenshot(str(target))
            screenshots_saved.append(str(target.relative_to(ROOT)).replace("\\", "/"))

        click_article_mode(driver, "original")
        checks["article_original_mode_hides_translation"] = True
        click_article_mode(driver, "bilingual")
        click_article_mode(driver, "translation")
        time.sleep(0.8)
        checks["article_translation_mode_keeps_records"] = \
            len(driver.find_elements(By.CSS_SELECTOR, '[data-transstack-overlay="article-translation"]')) == initial_hosts
        click_article_mode(driver, "bilingual")
        checks["display_modes_make_no_new_requests"] = len(trace()) == initial_batches

        driver.execute_script("scrollTo(0, document.documentElement.scrollHeight)")
        time.sleep(1.8)
        after_scroll = len(driver.find_elements(By.CSS_SELECTOR, '[data-transstack-overlay="article-translation"]'))
        batches_after_scroll = len(trace())
        scroll_state = driver.execute_script(
            """
            const overlays = Array.from(document.querySelectorAll('[data-transstack-overlay="article-translation"]'));
            const tail = document.querySelector('#returns');
            return {
              y: window.scrollY,
              maxY: document.documentElement.scrollHeight - window.innerHeight,
              tailTop: tail?.getBoundingClientRect().top ?? null,
              tailBottom: tail?.getBoundingClientRect().bottom ?? null,
              tailOverlay: Boolean(tail?.nextElementSibling?.matches('[data-transstack-overlay="article-translation"]')),
              overlayOwners: overlays.map(host => host.previousElementSibling?.id || host.previousElementSibling?.tagName || null),
            };
            """
        )
        driver.execute_script("scrollTo(0, 0)")
        time.sleep(1.2)
        metrics["scroll"] = {
            "initialHosts": initial_hosts, "afterScrollHosts": after_scroll,
            "initialBatches": initial_batches, "afterScrollBatches": batches_after_scroll,
            "batchesAfterReturn": len(trace()),
            "state": scroll_state,
        }
        checks["scroll_loads_more_and_cache_avoids_repeat"] = after_scroll > initial_hosts \
            and batches_after_scroll > initial_batches and len(trace()) == batches_after_scroll

        driver.switch_to.window(popup)
        driver.get(base + "/popup.html")
        popup_message(driver, {"type": "restoreArticle"}, HELP)
        driver.switch_to.window(site_handle)
        wait_until(lambda: not driver.find_elements(By.CSS_SELECTOR, '[data-transstack-overlay="article-translation"]'),
                   label="article restore")
        checks["restore_removes_overlays_and_restores_source"] = "none" not in str(
            driver.find_element(By.ID, "sample").value_of_css_property("display"))

        driver.switch_to.window(site_handle)
        driver.get(V8_PAGE)
        wait_until(lambda: driver.find_elements(By.ID, "v8-article"), label="v8 synthetic article")
        driver.switch_to.window(popup)
        driver.get(base + "/popup.html")
        clear_trace()
        popup_message(driver, {"type": "startArticle"}, V8_PAGE)
        driver.switch_to.window(site_handle)
        wait_until(
            lambda: driver.execute_script(
                "return Boolean(document.querySelector('#long-2001 + [data-transstack-overlay=\"article-translation\"]'))"
            ),
            timeout=30, label="split long paragraph result",
        )
        stable_count, stable_since = -1, time.time()
        settle_deadline = time.time() + 12
        while time.time() < settle_deadline:
            current_count = len([item for item in trace() if item["path"].endswith("/batch")])
            if current_count != stable_count:
                stable_count, stable_since = current_count, time.time()
            elif time.time() - stable_since >= 0.9:
                break
            time.sleep(0.25)
        long_hosts = len(driver.find_elements(By.CSS_SELECTOR, '[data-transstack-overlay="article-translation"]'))
        v8_requests = trace()
        batch_bodies = [item["body"] for item in v8_requests if item["path"].endswith("/batch")]
        all_segments = [segment for body in batch_bodies for segment in body.get("segments", [])]
        checks["article_batches_are_packed_within_effective_limits"] = bool(batch_bodies) and all(
            len(body.get("segments", [])) <= 8
            and sum(len(segment["text"]) for segment in body.get("segments", [])) <= 2000
            and all(len(segment["text"]) <= 4000 for segment in body.get("segments", []))
            for body in batch_bodies
        )
        segment_ids = [segment["id"] for segment in all_segments]
        checks["article_batch_segment_ids_are_unique"] = len(segment_ids) == len(set(segment_ids))
        long_fragments = [segment for segment in all_segments if segment["text"] and set(segment["text"]) == {"L"}]
        checks["oversized_paragraph_is_split_and_reassembled"] = sorted(len(item["text"]) for item in long_fragments) == [1, 2000] \
            and len({item["id"].rsplit("-", 1)[0] for item in long_fragments}) == 1 \
            and len(driver.find_elements(By.CSS_SELECTOR, '#long-2001 + [data-transstack-overlay="article-translation"]')) == 1
        serialized_batches = json.dumps(batch_bodies, ensure_ascii=False)
        checks["article_never_sends_hidden_or_excluded_content"] = "NOT FOR TRANSLATION" not in serialized_batches \
            and "NAVIGATION" not in serialized_batches and "FORM VALUE" not in serialized_batches
        checks["v8_initial_article_rendered"] = long_hosts >= 6
        initial_v8_batches = len(batch_bodies)
        if screenshots:
            target = SHOTS / f"{browser}-{CHANNEL}-article-v8.png"
            driver.save_screenshot(str(target))
            screenshots_saved.append(str(target.relative_to(ROOT)).replace("\\", "/"))

        driver.switch_to.window(popup)
        enabled_v8 = popup_message(driver, {"type": "toggleSelectionTool"}, V8_PAGE)
        if not enabled_v8.get("enabled"):
            raise AssertionError("Selection tool was not enabled on V8 page")
        driver.switch_to.window(site_handle)
        before_lookup = len(trace())
        select_word_in(driver, "#duplicate-second", "Bestellung")
        time.sleep(0.5)
        checks["selection_without_click_does_not_send_while_article_runs"] = len(trace()) == before_lookup
        click_selection_tool(driver, True, before_lookup)
        wait_until(lambda: len(trace()) > before_lookup, label="dictionary request beside article")
        lookup_state = wait_until(
            lambda: (lambda host: host.get_attribute("data-state") if host and
                     host.get_attribute("data-state") in ("result", "error") else None)(
                driver.find_elements(By.CSS_SELECTOR, '[data-transstack-overlay="selection"]')[0]
                if driver.find_elements(By.CSS_SELECTOR, '[data-transstack-overlay="selection"]') else None),
            label="initial dictionary result",
        )
        if lookup_state == "error":
            host = driver.find_element(By.CSS_SELECTOR, '[data-transstack-overlay="selection"]')
            raise AssertionError(f"Initial dictionary lookup failed: {host.get_attribute('data-error-code')}")
        lookup_request = trace()[-1]["body"]
        checks["lookup_beside_article_omits_context_by_default"] = \
            lookup_request.get("actionId") == "builtin-dictionary" and "contextText" not in lookup_request
        checks["lookup_does_not_interrupt_article"] = \
            len(driver.find_elements(By.CSS_SELECTOR, '[data-transstack-overlay="article-translation"]')) >= long_hosts \
            and len([item for item in trace() if item["path"].endswith("/batch")]) == initial_v8_batches
        if screenshots:
            target = SHOTS / f"{browser}-{CHANNEL}-selection-v8.png"
            driver.save_screenshot(str(target))
            screenshots_saved.append(str(target.relative_to(ROOT)).replace("\\", "/"))

        time.sleep(0.6)
        before_context = len(trace())
        for key in [Keys.TAB, Keys.TAB, Keys.TAB]:
            ActionChains(driver).send_keys(key).perform()
            time.sleep(0.15)
        ActionChains(driver).send_keys(Keys.SPACE).perform()
        time.sleep(0.2)
        ActionChains(driver).send_keys(Keys.TAB).perform()
        ActionChains(driver).send_keys(Keys.ENTER).perform()
        wait_until(lambda: len(trace()) > before_context, timeout=15, label="context lookup request")
        context_body = trace()[-1]["body"]
        checks["context_query_uses_selected_occurrence_sentence"] = \
            context_body.get("contextText") == "Diese Bestellung wird erst nach der Prüfung versendet."
        driver.find_element(By.TAG_NAME, "body").send_keys(Keys.ESCAPE)
        wait_until(lambda: not driver.find_elements(By.CSS_SELECTOR, '[data-transstack-overlay="selection"]'),
                   label="selection panel close leaves article")
        checks["closing_selection_panel_keeps_article_results"] = \
            len(driver.find_elements(By.CSS_SELECTOR, '[data-transstack-overlay="article-translation"]')) >= long_hosts

        click_article_mode(driver, "translation", probe="#block-a")
        checks["translation_only_falls_back_to_bilingual_for_interactive_paragraph"] = bool(driver.execute_script(
            """
            const link=document.querySelector('#interactive a');
            link.focus();
            return document.activeElement===link &&
              getComputedStyle(document.querySelector('#interactive')).display!=='none';
            """
        ))
        driver.execute_script("document.querySelector('#block-c').style.color='crimson'")
        click_article_mode(driver, "bilingual", probe="#block-a")
        time.sleep(0.4)
        style_state = driver.execute_script(
            """
            const a=document.querySelector('#block-a'), b=document.querySelector('#block-b'), c=document.querySelector('#block-c');
            return {
              aDisplay:getComputedStyle(a).display, aInline:a.style.display,
              bSpacing:getComputedStyle(b).letterSpacing,
              cDisplay:getComputedStyle(c).display, cInline:c.style.display,
              cColor:getComputedStyle(c).color
            };
            """
        )
        checks["style_restore_preserves_page_owned_inline_changes"] = \
            style_state["aDisplay"] != "none" and style_state["aInline"] == "" \
            and style_state["bSpacing"].replace(" ", "") == "0.1px" \
            and style_state["cDisplay"] != "none" and style_state["cInline"] == "" \
            and style_state["cColor"] == "rgb(220, 20, 60)"
        checks["mode_switches_do_not_issue_batch_requests"] = \
            len([item for item in trace() if item["path"].endswith("/batch")]) == initial_v8_batches

        driver.execute_script("document.querySelector('#inline-code').scrollIntoView({block:'center'})")
        inline_overlay = translation_text(driver, "#inline-code")
        table_overlay = translation_text(driver, "#table-value")
        safe_state = driver.execute_script(
            """
            const code=document.querySelector('#inline-code code');
            return {
              codeText:code.textContent,
              codeDisplay:getComputedStyle(code).display,
              codeBlockTranslated:Boolean(document.querySelector('#code-block').nextElementSibling?.matches(
                '[data-transstack-overlay="article-translation"]'))
            };
            """
        )
        safe_segments = [
            segment["text"] for item in trace() if item["path"].endswith("/batch")
            for segment in item["body"].get("segments", [])
        ]
        checks["readonly_table_and_inline_code_stay_safe"] = bool(inline_overlay and table_overlay) \
            and safe_state["codeText"] == "npm run build" and safe_state["codeDisplay"] != "none" \
            and not safe_state["codeBlockTranslated"] \
            and any("Die Lieferung erfolgt" in text for text in safe_segments) \
            and not any("npm run build" in text for text in safe_segments)

        driver.execute_script("document.querySelector('#mutate').scrollIntoView({block:'center'})")
        translation_text(driver, "#tail-two")
        stable_count, stable_since = -1, time.time()
        settle_deadline = time.time() + 8
        while time.time() < settle_deadline:
            current_count = len([item for item in trace() if item["path"].endswith("/batch")])
            if current_count != stable_count:
                stable_count, stable_since = current_count, time.time()
            elif time.time() - stable_since >= 0.7:
                break
            time.sleep(0.2)
        before_mutate_batches = len([item for item in trace() if item["path"].endswith("/batch")])
        before_mutate_overlays = len(driver.find_elements(By.CSS_SELECTOR, '[data-transstack-overlay="article-translation"]'))
        before_mutate_stats = article_stats(driver)
        driver.find_element(By.ID, "mutate").click()
        wait_until(lambda: article_stats(driver)["mutations"] >= before_mutate_stats["mutations"] + 500,
                   timeout=8, label="500 DOM mutations observed")
        time.sleep(0.7)
        after_mutate_stats = article_stats(driver)
        checks["bulk_dom_mutations_do_not_rescan_or_resend"] = \
            len([item for item in trace() if item["path"].endswith("/batch")]) == before_mutate_batches \
            and len(driver.find_elements(By.CSS_SELECTOR, '[data-transstack-overlay="article-translation"]')) \
            == before_mutate_overlays and after_mutate_stats["rootQueries"] == before_mutate_stats["rootQueries"]

        driver.execute_script("document.querySelector('#virtual-one').scrollIntoView({block:'center'})")
        old_virtual = translation_text(driver, "#virtual-one")
        previous_virtual_texts = {
            segment["text"] for item in trace() if item["path"].endswith("/batch")
            for segment in item["body"].get("segments", [])
        }
        virtual_batch_index = len(trace())
        driver.execute_script("document.querySelector('#change-virtual').click()")
        new_virtual = wait_until(
            lambda: (lambda value: value if value and value != old_virtual else None)(
                translation_text(driver, "#virtual-one", 2)),
            timeout=10, label="reused virtual row retranslation",
        )
        virtual_added = [
            segment["text"] for item in trace()[virtual_batch_index:] if item["path"].endswith("/batch")
            for segment in item["body"].get("segments", [])
        ]
        checks["virtual_row_reuse_replaces_old_translation"] = bool(new_virtual) \
            and any("virtuell wiederverwendete" in text for text in virtual_added) \
            and not any(text in previous_virtual_texts for text in virtual_added)

        previous_append_texts = previous_virtual_texts | set(virtual_added)
        append_batch_index = len(trace())
        driver.execute_script("document.querySelector('#append-more').click()")
        driver.execute_script("document.querySelector('#late-6').scrollIntoView({block:'center'})")
        first_late = translation_text(driver, "#late-1")
        last_late = translation_text(driver, "#late-6")
        append_added = [
            segment["text"] for item in trace()[append_batch_index:] if item["path"].endswith("/batch")
            for segment in item["body"].get("segments", [])
        ]
        checks["appended_infinite_scroll_paragraphs_load_once"] = bool(first_late and last_late) \
            and any("Später geladener Absatz 1" in text for text in append_added) \
            and any("Später geladener Absatz 6" in text for text in append_added) \
            and len(append_added) == len(set(append_added)) \
            and not any(text in previous_append_texts for text in append_added)

        driver.execute_script("scrollTo(0,0); getSelection()?.removeAllRanges();")
        paragraph = driver.find_element(By.ID, "duplicate-first")
        ActionChains(driver).move_to_element(paragraph).perform()
        time.sleep(0.25)
        before_paragraph = len(trace())
        paragraph_chord = ("ctrl", "shift", "5") if browser == "edge" else ("alt", "shift", "p")
        press_chord(driver, paragraph_chord)
        wait_until(lambda: len(trace()) > before_paragraph, timeout=10, label="paragraph shortcut request")
        paragraph_body = trace()[before_paragraph]["body"]
        checks["paragraph_shortcut_translates_pointer_paragraph_only"] = \
            paragraph_body.get("actionId") == "builtin-translate" \
            and paragraph_body.get("text") == "Die erste Bestellung wird im Konto angezeigt. Die zweite Bestellung braucht eine Bestätigung."
        wait_selection_state(driver, "result")
        press_chord(driver, paragraph_chord)
        wait_until(lambda: not driver.find_elements(By.CSS_SELECTOR, '[data-transstack-overlay="selection"]'),
                   timeout=8, label="repeated paragraph shortcut collapses")
        time.sleep(0.25)
        checks["repeated_paragraph_shortcut_collapses_without_resend"] = len(trace()) == before_paragraph + 1

        batches_before_spa = len([item for item in trace() if item["path"].endswith("/batch")])
        driver.execute_script("history.pushState({}, '', location.href + '?spa=1')")
        wait_until(lambda: not driver.find_elements(By.CSS_SELECTOR, '[data-transstack-overlay="article-translation"]'),
                   timeout=8, label="SPA navigation clears article DOM")
        checks["spa_navigation_clears_article_and_does_not_replay"] = \
            not driver.find_elements(By.CSS_SELECTOR, '[data-transstack-overlay="article-toolbar"]') \
            and len([item for item in trace() if item["path"].endswith("/batch")]) == batches_before_spa

        driver.get(FLOW_PAGE)
        wait_until(lambda: driver.find_elements(By.ID, "flow-next"), label="flow fixture")
        driver.switch_to.window(popup)
        driver.get(base + "/popup.html")
        clear_trace()
        popup_message(driver, {"type": "startArticle"}, FLOW_PAGE)
        driver.switch_to.window(site_handle)
        wait_until(lambda: len([item for item in trace() if item["path"].endswith("/batch")]) >= 1,
                   timeout=6, label="slow article batch")
        click_overlay_control(driver, "article-toolbar", "stop")
        wait_until(lambda: article_phase(driver) == "paused", timeout=5, label="article stopped")
        time.sleep(2.4)
        stopped_batches = [item for item in trace() if item["path"].endswith("/batch")]
        stopped_counts = json.loads(article_host(driver).get_attribute("data-counts") or "{}")
        checks["stopping_slow_article_does_not_auto_replay_unknown_batch"] = \
            len(stopped_batches) == 1 and stopped_counts.get("unknown", 0) > 0

        driver.execute_script("document.querySelector('#flow-next').scrollIntoView({block:'center'})")
        time.sleep(0.35)
        click_overlay_control(driver, "article-toolbar", "continue")
        wait_until(lambda: len([item for item in trace() if item["path"].endswith("/batch")]) >= 2,
                   timeout=8, label="continue remaining paragraph")
        continuation_text = translation_text(driver, "#flow-next")
        continued_batches = [item for item in trace() if item["path"].endswith("/batch")]
        first_segments = continued_batches[0]["body"].get("segments", [])
        second_segments = continued_batches[1]["body"].get("segments", [])
        first_texts = [segment["text"] for segment in first_segments]
        second_texts = [segment["text"] for segment in second_segments]
        flow_texts = driver.execute_script(
            "return [...document.querySelectorAll('article p')].map(node => node.textContent.trim())"
        )
        checks["continue_sends_only_remaining_paragraph"] = bool(continuation_text) \
            and bool(second_texts) \
            and "Continuation paragraph after the stopped batch." in second_texts \
            and len(second_texts) == len(set(second_texts)) \
            and not (set(second_texts) & set(first_texts)) \
            and set(second_texts) <= (set(flow_texts) - set(first_texts))

        wait_until(
            lambda: json.loads(article_host(driver).get_attribute("data-runtime") or "{}").get("inFlight") == 0,
            timeout=5,
            label="continue batch settles",
        )
        retry_source = next(text for text in flow_texts if text in first_texts)
        driver.execute_script(
            """
            const source = [...document.querySelectorAll('article p')]
              .find(node => node.textContent.trim() === arguments[0]);
            if (source) {
              source.id = 'flow-retry-target';
              source.scrollIntoView({block:'center'});
            }
            """,
            retry_source,
        )
        time.sleep(0.35)
        click_overlay_control(driver, "article-toolbar", "retry")
        wait_until(lambda: len([item for item in trace() if item["path"].endswith("/batch")]) >= 3,
                   timeout=8, label="explicit retry batch")
        retry_batches = [item for item in trace() if item["path"].endswith("/batch")]
        retry_segments = retry_batches[2]["body"].get("segments", [])
        retry_texts = [segment["text"] for segment in retry_segments]
        retry_overlay = translation_text(driver, "#flow-retry-target", timeout=12)
        checks["explicit_retry_replays_only_unknown_paragraphs"] = bool(retry_overlay) \
            and bool(retry_texts) \
            and retry_source in retry_texts \
            and len(retry_texts) == len(set(retry_texts)) \
            and set(retry_texts) <= set(first_texts) \
            and not (set(retry_texts) & set(second_texts)) \
            and all(text == "Stoppen und Fortsetzen" or text.startswith("Deliberate slow fixture")
                    for text in retry_texts)
        driver.switch_to.window(popup)
        popup_message(driver, {"type": "restoreArticle"}, FLOW_PAGE)
        driver.switch_to.window(site_handle)
        wait_until(lambda: not driver.find_elements(By.CSS_SELECTOR, '[data-transstack-overlay="article-toolbar"]'),
                   label="flow article restore")

        driver.get(REGION_PAGE)
        wait_until(lambda: driver.find_elements(By.ID, "plain-region"), label="region fixture")
        driver.switch_to.window(popup)
        driver.get(base + "/popup.html")
        clear_trace()
        popup_message(driver, {"type": "pickArticleRegion"}, REGION_PAGE)
        driver.switch_to.window(site_handle)
        picker_host = overlay_host(driver, "region-picker")
        region_two = driver.find_element(By.ID, "region-two")
        ActionChains(driver).move_to_element(region_two).perform()
        wait_until(
            lambda: picker_host.get_attribute("data-preview-state") == "preview"
            and picker_host.get_attribute("data-preview-count") == "3",
            label="region preview count",
        )
        checks["region_hover_preview_sends_nothing"] = trace() == []
        region_two.click()
        wait_until(
            lambda: picker_host.get_attribute("data-preview-state") == "locked"
            and picker_host.get_attribute("data-preview-count") == "3",
            label="region lock preview",
        )
        checks["region_lock_before_confirm_sends_nothing"] = trace() == []
        click_overlay_control(driver, "region-picker", "confirm")
        wait_until(lambda: len([item for item in trace() if item["path"].endswith("/batch")]) >= 1,
                   timeout=8, label="region article request")
        region_one_text = translation_text(driver, "#region-one")
        region_two_text = translation_text(driver, "#region-two")
        region_three_text = translation_text(driver, "#region-three")
        region_payload = json.dumps(trace(), ensure_ascii=False)
        checks["region_translation_sends_only_locked_safe_area"] = bool(
            region_one_text and region_two_text and region_three_text
        ) and "erste Abschnitt" in region_payload and "zweite Abschnitt" in region_payload \
            and "dritte Abschnitt" in region_payload and "NAVIGATION REGION" not in region_payload \
            and "REGION FORM" not in region_payload and "REGION CODE" not in region_payload
        driver.switch_to.window(popup)
        popup_message(driver, {"type": "restoreArticle"}, REGION_PAGE)
        driver.switch_to.window(site_handle)
        wait_until(lambda: not driver.find_elements(By.CSS_SELECTOR, '[data-transstack-overlay="article-toolbar"]'),
                   label="region article restore")

        driver.switch_to.window(site_handle)
        driver.get(HELP)
        driver.switch_to.window(popup)
        handles_before = set(driver.window_handles)
        opened = async_script(
            driver,
            """
            const api=globalThis.browser || globalThis.chrome;
            const tabs=await api.tabs.query({});
            const site=tabs.find(item=>item.url && item.url.startsWith(args[0]));
            await api.tabs.update(site.id,{active:true});
            document.getElementById('open-pdf').click();
            return true;
            """,
            HELP,
        )
        if not opened["ok"]:
            raise AssertionError(opened["error"])
        new_handle = wait_until(
            lambda: next((handle for handle in driver.window_handles if handle not in handles_before), None),
            label="PDF workbench tab",
        )
        driver.switch_to.window(new_handle)
        wait_until(lambda: driver.current_url == ORIGIN + "/document", label="fixed document URL")
        wait_until(lambda: driver.find_elements(By.CSS_SELECTOR, 'input[type="file"]'), label="PDF file picker")
        checks["pdf_entry_opens_fixed_document_only"] = driver.current_url == ORIGIN + "/document" \
            and "help.html" not in driver.current_url
        if screenshots:
            sample = ARTIFACTS / "fixtures" / "synthetic.pdf"
            demo_pdf(sample)
            driver.find_element(By.CSS_SELECTOR, 'input[type="file"]').send_keys(str(sample))
            wait_until(lambda: "1 pages classified locally" in driver.find_element(By.TAG_NAME, "body").text,
                       label="PDF workbench preview")
            target = SHOTS / f"{browser}-{CHANNEL}-pdf-workbench.png"
            driver.save_screenshot(str(target))
            screenshots_saved.append(str(target.relative_to(ROOT)).replace("\\", "/"))

        driver.get(ORIGIN + "/extensions")
        revoke = f"//div[contains(@class,'control-row')][.//strong[contains(normalize-space(.), '{device_id[:8].upper()}')]]" \
                 "//button[contains(., 'Revoke') or contains(., '撤销')]"
        wait_until(lambda: driver.find_elements(By.XPATH, revoke),
                   label="paired device row")
        driver.find_element(By.XPATH, revoke).click()
        wait_until(lambda: not driver.find_elements(By.XPATH, revoke),
                   label="device revocation")
        revoked_popup = open_popup(driver, base, expect_models=False)
        wait_until(lambda: not driver.find_element(By.ID, "quick-run").is_enabled(), label="revoked extension state")
        clear_trace()
        driver.find_element(By.ID, "quick-text").send_keys("Must not send after device revocation.")
        if driver.find_element(By.ID, "quick-run").is_enabled():
            driver.find_element(By.ID, "quick-run").click()
            wait_until(lambda: driver.find_element(By.ID, "quick-notice").text or driver.find_element(By.ID, "global-notice").text,
                       label="revocation error")
        time.sleep(0.5)
        checks["revoked_device_cannot_send"] = trace() == []
        if revoked_popup == site_handle:
            driver.switch_to.window(site_handle)
        suffix = "-dev" if CHANNEL == "dev" else ""
        store = "chrome-web-store" if browser == "chrome" else "microsoft-edge" if browser == "edge" else "firefox-amo"
        package = BUILD_ROOT / "candidates" / store / f"transstack-{EXTENSION_VERSION}-{store}{suffix}.zip"
        return {
            "browser": browser,
            "browserVersion": driver.capabilities.get("browserVersion"),
            "executable": CHROME_BINARY.as_posix() if browser == "chrome" else
                EDGE_BINARY.as_posix() if browser == "edge" else FIREFOX_BINARY.as_posix(),
            "launchMode": launch_mode,
            "extensionVersion": EXTENSION_VERSION,
            "channel": CHANNEL,
            "developmentChannel": CHANNEL == "dev",
            "productionHttpsOnly": CHANNEL == "production",
            "origin": ORIGIN,
            "package": str(package.relative_to(ROOT)).replace("\\", "/"),
            "packageSha256": hashlib.sha256(package.read_bytes()).hexdigest(),
            "backend": "TransStack server fixture with isolated in-memory SQLite and mock model",
            "realProviderVerified": False,
            "signed": False,
            "checks": checks,
            "metrics": metrics,
            "screenshots": screenshots_saved,
            "passed": all(checks.values()),
        }
    except Exception as error:
        error.verified_checks = checks
        error.browser_version = driver.capabilities.get("browserVersion")
        error.screenshots = screenshots_saved
        raise
    finally:
        driver.quit()


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--browser", action="append", choices=["chrome", "edge", "firefox"], required=True)
    parser.add_argument("--channel", choices=["dev", "production"], default="dev")
    parser.add_argument("--origin")
    parser.add_argument("--artifacts", type=Path)
    parser.add_argument("--report", type=Path)
    args = parser.parse_args()
    configure(args)
    report = args.report or (ARTIFACTS / f"extension-browser-acceptance-{CHANNEL}.json")
    results = []
    for browser in args.browser:
        started = time.time()
        try:
            result = accept(browser, screenshots=True)
        except Exception as error:
            result = {"browser": browser, "passed": False, "error": f"{type(error).__name__}: {error}",
                      "traceback": traceback.format_exc()}
            if hasattr(error, "verified_checks"):
                result.update({"checks": error.verified_checks, "browserVersion": error.browser_version,
                               "screenshots": error.screenshots})
        result["seconds"] = round(time.time() - started, 1)
        results.append(result)
        print(json.dumps(result, ensure_ascii=False, indent=2), flush=True)
    report.parent.mkdir(parents=True, exist_ok=True)
    report.write_text(json.dumps(results, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    if not all(item["passed"] for item in results):
        raise SystemExit(1)


if __name__ == "__main__":
    main()
