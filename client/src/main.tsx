import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";
import App from "./App.tsx";
import "./index.css";
import { DeskContext } from "./lib/desk-context.ts";
import { Desk } from "./lib/desk.ts";

// A phone's keyboard covers the page instead of shrinking it, so the page follows what is visible.
const fit = () => {
  const height = window.visualViewport?.height ?? window.innerHeight;
  document.documentElement.style.setProperty("--app-height", `${height}px`);
};
fit();
window.visualViewport?.addEventListener("resize", fit);

const desk = new Desk();
desk.start();

const root = document.querySelector("#root");
if (!root) {
  throw new Error("The page has no #root.");
}
createRoot(root).render(
  <StrictMode>
    <DeskContext value={desk}>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </DeskContext>
  </StrictMode>,
);
