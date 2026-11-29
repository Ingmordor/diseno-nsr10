import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "katex/dist/katex.min.css";
import "./index.css";
import App from "./App";

// Fuentes de la memoria listas antes de abrirla, para que su texto no aparezca en blanco
void document.fonts?.load("13px KaTeX_Main");
void document.fonts?.load("bold 13px KaTeX_Main");

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
