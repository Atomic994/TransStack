"""Load the final store-release packages in installed Chrome, Edge, and Firefox.

This is a focused package smoke test, not the full extension acceptance suite.
Chromium browsers load an unpacked copy extracted from the exact upload ZIP.
Firefox installs the exact upload ZIP temporarily through geckodriver.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import tempfile
import time
import traceback
import zipfile
from pathlib import Path
from typing import Any, Callable

from selenium import webdriver
from selenium.webdriver.chrome.options import Options as ChromeOptions
from selenium.webdriver.common.by import By
from selenium.webdriver.edge.options import Options as EdgeOptions
from selenium.webdriver.firefox.options import Options as FirefoxOptions
from selenium.webdriver.firefox.service import Service as FirefoxService


ROOT = Path(__file__).resolve().parents[2]
VERSION = json.loads((ROOT / "extension" / "version.json").read_text(encoding="utf-8"))["version"]
RELEASE_ROOT = ROOT / "dist" / "store-release" / VERSION
REPORT = RELEASE_ROOT / "validation" / "browser-package-smoke.json"

BROWSERS = {
    "chrome-web-store": {
        "browser": "chrome",
        "label": "Google Chrome",
        "binary": Path(r"C:\Program Files\Google\Chrome\Application\chrome.exe"),
        "package": RELEASE_ROOT / "chrome-web-store" / "upload" / f"transstack-{VERSION}-chrome-web-store.zip",
    },
    "microsoft-edge": {
        "browser": "edge",
        "label": "Microsoft Edge",
        "binary": Path(r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"),
        "package": RELEASE_ROOT / "microsoft-edge" / "upload" / f"transstack-{VERSION}-microsoft-edge.zip",
    },
    "firefox-amo": {
        "browser": "firefox",
        "label": "Mozilla Firefox",
        "binary": Path(r"C:\Program Files\Mozilla Firefox\firefox.exe"),
        "geckodriver": Path.home() / ".cache" / "selenium" / "geckodriver" / "win64" / "0.37.1" / "geckodriver.exe",
        "package": RELEASE_ROOT / "firefox-amo" / "upload" / f"transstack-{VERSION}-firefox-amo.zip",
    },
}


def wait_until(action: Callable[[], Any], timeout: float = 12.0, interval: float = 0.15, label: str = "") -> Any:
    deadline = time.time() + timeout
    last_error: Exception | None = None
    while time.time() < deadline:
        try:
            value = action()
            if value:
                return value
        except Exception as error:  # browsers report transient navigation and context errors
            last_error = error
        time.sleep(interval)
    if last_error:
        raise AssertionError(f"Timed out waiting for {label}: {last_error}") from last_error
    raise AssertionError(f"Timed out waiting for {label}")


def safe_extract(archive: Path, destination: Path) -> None:
    destination.mkdir(parents=True, exist_ok=True)
    root = destination.resolve()
    with zipfile.ZipFile(archive) as bundle:
        for member in bundle.infolist():
            target = (destination / member.filename).resolve()
            if target != root and root not in target.parents:
                raise ValueError(f"Unsafe ZIP path: {member.filename}")
        bundle.extractall(destination)


def async_script(driver: webdriver.Remote, script: str, *args: Any) -> Any:
    result = driver.execute_async_script(script, *args)
    if not result or not result.get("ok"):
        raise AssertionError((result or {}).get("error", "Extension script failed"))
    return result.get("value")


def browser_runtime_probe(driver: webdriver.Remote) -> dict[str, Any]:
    return async_script(
        driver,
        """
        const done = arguments[arguments.length - 1];
        (async () => {
          const api = globalThis.browser || globalThis.chrome;
          const manifest = api.runtime.getManifest();
          const snapshot = await api.runtime.sendMessage({ type: "snapshot" });
          done({
            ok: true,
            value: {
              id: api.runtime.id,
              manifest,
              snapshot
            }
          });
        })().catch(error => done({ ok: false, error: String(error && error.stack || error) }));
        """,
    )


def open_extension_tab(driver: webdriver.Remote, base: str, path: str) -> None:
    driver.switch_to.new_window("tab")
    driver.get(f"{base}/{path}")


def exercise_extension_pages(driver: webdriver.Remote, base: str, store: str) -> dict[str, Any]:
    checks: dict[str, bool] = {}

    welcome_handle = wait_until(
        lambda: next(
            (
                handle
                for handle in driver.window_handles
                if driver.switch_to.window(handle) is None and driver.current_url == f"{base}/welcome.html"
            ),
            None,
        ),
        timeout=10,
        label="first-install welcome tab",
    )
    driver.switch_to.window(welcome_handle)
    wait_until(lambda: driver.find_elements(By.ID, "show-demo"), label="welcome guide controls")
    heading = driver.find_element(By.TAG_NAME, "h1").text.lower()
    checks["first_install_opens_welcome"] = "installed" in heading
    checks["welcome_loads_bundled_styles"] = driver.execute_script(
        "return getComputedStyle(document.body).fontFamily.length > 0 && getComputedStyle(document.querySelector('button')).borderRadius !== '0px';"
    )

    driver.find_element(By.ID, "show-demo").click()
    wait_until(lambda: driver.find_element(By.ID, "demo").is_displayed(), label="offline demo")
    driver.find_element(By.CSS_SELECTOR, '[data-mode="original"]').click()
    original_hidden = driver.find_element(By.CSS_SELECTOR, "[data-translation]").get_attribute("hidden") is not None
    original_shown = driver.find_element(By.CSS_SELECTOR, "[data-original]").is_displayed()
    driver.find_element(By.CSS_SELECTOR, '[data-mode="translation"]').click()
    translation_hidden = driver.find_element(By.CSS_SELECTOR, "[data-original]").get_attribute("hidden") is not None
    translation_shown = driver.find_element(By.CSS_SELECTOR, "[data-translation]").is_displayed()
    driver.find_element(By.CSS_SELECTOR, '[data-mode="bilingual"]').click()
    both_shown = (
        driver.find_element(By.CSS_SELECTOR, "[data-original]").is_displayed()
        and driver.find_element(By.CSS_SELECTOR, "[data-translation]").is_displayed()
    )
    driver.find_element(By.ID, "word").click()
    wait_until(lambda: driver.find_element(By.ID, "definition").is_displayed(), label="offline lookup")
    checks["offline_demo_switches_modes"] = original_hidden and original_shown and translation_hidden and translation_shown and both_shown
    checks["offline_lookup_opens"] = driver.find_element(By.ID, "definition").is_displayed()

    open_extension_tab(driver, base, "popup.html")
    wait_until(lambda: driver.find_elements(By.ID, "quick-text"), label="popup input form")
    checks["popup_renders"] = (
        driver.find_element(By.ID, "quick-text").is_displayed()
        and driver.find_element(By.ID, "quick-run").is_displayed()
    )
    driver.find_element(By.ID, "tab-page").click()
    wait_until(lambda: driver.find_element(By.ID, "panel-page").is_displayed(), label="current-page panel")
    pdf_button = driver.find_element(By.ID, "open-pdf")
    checks["current_page_pdf_entry_present_and_pair_gated"] = pdf_button.is_displayed() and not pdf_button.is_enabled()

    runtime = browser_runtime_probe(driver)
    manifest = runtime["manifest"]
    snapshot = runtime.get("snapshot") or {}
    checks["background_service_responds"] = snapshot.get("ok") is True and isinstance(snapshot.get("value"), dict)
    checks["runtime_manifest_version"] = manifest.get("version") == VERSION
    checks["runtime_manifest_permissions"] = manifest.get("permissions") == ["activeTab", "scripting", "contextMenus"]
    checks["runtime_manifest_no_always_on_hosts"] = manifest.get("host_permissions") == []
    checks["runtime_manifest_optional_hosts"] = manifest.get("optional_host_permissions") == ["https://*/*"]
    if store == "firefox-amo":
        gecko = manifest.get("browser_specific_settings", {}).get("gecko", {})
        checks["runtime_gecko_id"] = gecko.get("id") == "web-translation@transstack.local"
        checks["runtime_firefox_data_consent"] = gecko.get("data_collection_permissions", {}).get("required") == [
            "websiteContent",
            "authenticationInfo",
        ]
    else:
        checks["runtime_chromium_minimum"] = manifest.get("minimum_chrome_version") == "116"

    return {
        "checks": checks,
        "runtimeId": runtime.get("id"),
        "snapshot": snapshot,
    }


def run_chromium(store: str, config: dict[str, Any], archive: Path) -> dict[str, Any]:
    edge = store == "microsoft-edge"
    binary = config["binary"]
    if not binary.exists():
        raise FileNotFoundError(f"Browser executable is missing: {binary}")
    with tempfile.TemporaryDirectory(prefix=f"transstack-{store}-") as directory:
        unpacked = Path(directory) / "extension"
        safe_extract(archive, unpacked)
        options = EdgeOptions() if edge else ChromeOptions()
        options.binary_location = str(binary)
        options.enable_bidi = True
        options.enable_webextensions = True
        options.add_experimental_option("enableExtensionTargets", True)
        options.add_argument("--no-first-run")
        options.add_argument("--window-position=0,0")
        options.add_argument("--window-size=1200,850")
        options.add_argument("--lang=en-US")
        driver = webdriver.Edge(options=options) if edge else webdriver.Chrome(options=options)
        try:
            installed = driver.webextension.install(path=str(unpacked))
            extension_id = installed["extension"]
            base = f"chrome-extension://{extension_id}"
            time.sleep(1.0)
            result = exercise_extension_pages(driver, base, store)
            return {
                "passed": all(result["checks"].values()),
                "browserVersion": driver.capabilities.get("browserVersion"),
                "executable": str(binary),
                "launchMode": "WebDriver BiDi install of the extracted upload ZIP",
                **result,
            }
        finally:
            driver.quit()


def run_firefox(store: str, config: dict[str, Any], archive: Path) -> dict[str, Any]:
    binary = config["binary"]
    geckodriver = config["geckodriver"]
    if not binary.exists():
        raise FileNotFoundError(f"Firefox executable is missing: {binary}")
    if not geckodriver.exists():
        raise FileNotFoundError(f"geckodriver is missing: {geckodriver}")
    options = FirefoxOptions()
    options.binary_location = str(binary)
    options.add_argument("--width=1200")
    options.add_argument("--height=850")
    options.set_preference("intl.locale.requested", "en-US")
    options.set_preference("intl.accept_languages", "en-US,en")
    service = FirefoxService(str(geckodriver), service_args=["--allow-system-access"])
    driver = webdriver.Firefox(options=options, service=service)
    try:
        addon_id = driver.install_addon(str(archive), temporary=True)
        time.sleep(1.2)
        profile = Path(driver.capabilities["moz:profile"])
        preferences = (profile / "prefs.js").read_text(encoding="utf-8")
        line = next(item for item in preferences.splitlines() if item.startswith('user_pref("extensions.webextensions.uuids"'))
        raw = line.split(", ", 1)[1].rsplit(");", 1)[0]
        extension_id = json.loads(json.loads(raw))[addon_id]
        base = f"moz-extension://{extension_id}"
        result = exercise_extension_pages(driver, base, store)
        return {
            "passed": all(result["checks"].values()),
            "browserVersion": driver.capabilities.get("browserVersion"),
            "executable": str(binary),
            "launchMode": "temporary add-on install of the exact upload ZIP via geckodriver",
            "addonId": addon_id,
            **result,
        }
    finally:
        driver.quit()


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--store", action="append", choices=list(BROWSERS), default=None)
    parser.add_argument("--output", type=Path, default=REPORT)
    args = parser.parse_args()
    stores = args.store or list(BROWSERS)
    results: list[dict[str, Any]] = []
    for store in stores:
        config = BROWSERS[store]
        archive: Path = config["package"]
        started = time.time()
        entry: dict[str, Any] = {
            "store": store,
            "label": config["label"],
            "package": str(archive.relative_to(ROOT)).replace("\\", "/"),
            "version": VERSION,
        }
        try:
            if not archive.exists():
                raise FileNotFoundError(f"Upload package is missing: {archive}")
            entry["sha256"] = hashlib.sha256(archive.read_bytes()).hexdigest()
            result = run_firefox(store, config, archive) if store == "firefox-amo" else run_chromium(store, config, archive)
            entry.update(result)
        except Exception as error:
            entry.update({
                "passed": False,
                "error": f"{type(error).__name__}: {error}",
                "traceback": traceback.format_exc(),
            })
        entry["seconds"] = round(time.time() - started, 2)
        results.append(entry)
        print(json.dumps(entry, ensure_ascii=False, indent=2), flush=True)
    report = {
        "version": VERSION,
        "generatedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "scope": "Real-browser package smoke: install, welcome guide, offline demo/lookup, popup, PDF gate, runtime permissions, background response. Not the full acceptance suite.",
        "passed": all(item.get("passed") for item in results),
        "results": results,
    }
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    if not report["passed"]:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
