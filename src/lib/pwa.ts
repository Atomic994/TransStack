import { useSyncExternalStore } from "react";

export type PwaInstallOutcome = "accepted" | "dismissed" | "unavailable";

export interface BeforeInstallPromptEvent extends Event {
  readonly platforms: readonly string[];
  readonly userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
  prompt(): Promise<void>;
}

export interface PwaState {
  installAvailable: boolean;
  installed: boolean;
  manualInstall: "ios" | null;
}

const listeners = new Set<() => void>();
let initialized = false;
let deferredPrompt: BeforeInstallPromptEvent | null = null;
let state: PwaState = { installAvailable: false, installed: false, manualInstall: null };

type PwaWindow = Window & { __transstackBeforeInstallPrompt?: BeforeInstallPromptEvent | null };

function capturePrompt(event: BeforeInstallPromptEvent) {
  deferredPrompt = event;
  (window as PwaWindow).__transstackBeforeInstallPrompt = event;
  publish({ installAvailable: true });
}

function publish(patch: Partial<PwaState>) {
  state = { ...state, ...patch };
  for (const listener of listeners) listener();
}

function consumeStoredPrompt() {
  const stored = (window as PwaWindow).__transstackBeforeInstallPrompt;
  if (stored && deferredPrompt !== stored) capturePrompt(stored);
}

function isStandalone() {
  return window.matchMedia?.("(display-mode: standalone)").matches === true
    || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

function isIos() {
  return /iphone|ipad|ipod/i.test(navigator.userAgent)
    || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

function subscribePwa(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function getPwaState() {
  return state;
}

export function usePwaState() {
  return useSyncExternalStore(subscribePwa, getPwaState, getPwaState);
}

function registerServiceWorker() {
  if (!import.meta.env.PROD || !("serviceWorker" in navigator) || !window.isSecureContext) return;
  const start = () => {
    const scope = new URL(import.meta.env.BASE_URL, window.location.origin);
    void navigator.serviceWorker.register(new URL("sw.js", scope), {
      scope: scope.pathname,
      updateViaCache: "none",
    }).then(registration => {
      let lastUpdate = Date.now();
      const checkForUpdate = () => {
        if (document.visibilityState !== "visible" || Date.now() - lastUpdate < 30 * 60_000) return;
        lastUpdate = Date.now();
        void registration.update().catch(() => {});
      };
      document.addEventListener("visibilitychange", checkForUpdate);
      window.addEventListener("online", checkForUpdate);
    }).catch(() => {});
  };
  if (document.readyState === "complete") start();
  else window.addEventListener("load", start, { once: true });
}

export function initPwa() {
  if (initialized || typeof window === "undefined") return;
  initialized = true;
  const installed = isStandalone();
  state = { installAvailable: false, installed, manualInstall: !installed && isIos() ? "ios" : null };
  window.addEventListener("transstack:beforeinstallprompt", consumeStoredPrompt);
  consumeStoredPrompt();
  window.addEventListener("beforeinstallprompt", event => {
    if (event.defaultPrevented) {
      consumeStoredPrompt();
      return;
    }
    event.preventDefault();
    capturePrompt(event as BeforeInstallPromptEvent);
  });
  window.addEventListener("appinstalled", () => {
    deferredPrompt = null;
    (window as PwaWindow).__transstackBeforeInstallPrompt = null;
    publish({ installAvailable: false, installed: true, manualInstall: null });
  });
  window.matchMedia?.("(display-mode: standalone)").addEventListener("change", event => {
    const running = event.matches;
    if (running) {
      deferredPrompt = null;
      (window as PwaWindow).__transstackBeforeInstallPrompt = null;
    }
    publish({
      installed: running,
      installAvailable: running ? false : state.installAvailable,
      manualInstall: running || !isIos() ? null : "ios",
    });
  });
  registerServiceWorker();
}

export async function requestPwaInstall(): Promise<PwaInstallOutcome> {
  const event = deferredPrompt;
  if (!event) return "unavailable";
  deferredPrompt = null;
  (window as PwaWindow).__transstackBeforeInstallPrompt = null;
  publish({ installAvailable: false });
  try {
    await event.prompt();
    const choice = await event.userChoice;
    if (choice.outcome === "accepted") {
      publish({ installed: true, installAvailable: false, manualInstall: null });
    }
    return choice.outcome;
  } catch {
    return "unavailable";
  }
}
