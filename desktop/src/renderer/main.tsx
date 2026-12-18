import React from "react";
import ReactDOM from "react-dom/client";
import { App } from "./App";
import { ToastApp } from "./ToastApp";
import { ViewerApp } from "./ViewerApp";
import "./styles.css";

const hash = window.location.hash || "";
const isViewerMode = hash.startsWith("#viewer");
const isToastMode = hash.startsWith("#toast");

if (isToastMode) {
  document.documentElement.classList.add("toast-mode");
  document.body.classList.add("toast-mode");
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {isToastMode ? <ToastApp /> : isViewerMode ? <ViewerApp /> : <App />}
  </React.StrictMode>,
);
