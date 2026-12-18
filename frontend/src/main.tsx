import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./index.css";
import { bootThemeInBrowser } from "./theme/applyTheme";

// Applies the cached theme synchronously before first render; the fresh theme follows async.
void bootThemeInBrowser();

const rootEl = document.getElementById("root");
if (!rootEl) {
  throw new Error("Root element #root not found");
}

createRoot(rootEl).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
