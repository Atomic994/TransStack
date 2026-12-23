import { createRoot } from "react-dom/client";
import { Suspense } from "react";
import "./index.css";
import App from "./App.tsx";
import ThemeProvider from "./providers/ThemeProvider.tsx";
import WorkspaceSkeleton from "./components/common/WorkspaceSkeleton.tsx";
import "./i18n";
import "./styles/globals.css";
import "./styles/platform.css";
import "./styles/v3.css";
import "./styles/workspace.css";
import "./styles/skeleton.css";
import "./styles/extensions.css";
import { initPwa } from "@/lib/pwa";

initPwa();
createRoot(document.getElementById("root")!).render(<ThemeProvider><Suspense fallback={<WorkspaceSkeleton />}><App /></Suspense></ThemeProvider>);
