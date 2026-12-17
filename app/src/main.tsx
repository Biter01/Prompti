import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { demoHost } from "./host/demo";
import { isTauri, tauriHost } from "./host/tauriHost";
import { Session } from "./lib/session";
import "./styles.css";

const session = new Session(isTauri() ? tauriHost : demoHost());

createRoot(document.getElementById("root") as HTMLElement).render(
  <StrictMode>
    <App session={session} />
  </StrictMode>,
);
