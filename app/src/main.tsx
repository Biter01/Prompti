import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { isTauri, tauriHost } from "./host/tauriHost";
import { Session } from "./lib/session";
import "./styles.css";

// The browser demo is loaded only in the browser: in the desktop app the example spec it
// bundles must not be part of the dev server's module graph (see vite.config.ts).
const host = isTauri() ? tauriHost : (await import("./host/demo")).demoHost();
const session = new Session(host);

createRoot(document.getElementById("root") as HTMLElement).render(
  <StrictMode>
    <App session={session} />
  </StrictMode>,
);
