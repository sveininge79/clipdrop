import React from "react";
import ReactDOM from "react-dom/client";
import { App } from "./App";
import { ViewerApp } from "./ViewerApp";
import "./styles.css";

const isViewerMode = window.location.hash.startsWith("#viewer");

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>{isViewerMode ? <ViewerApp /> : <App />}</React.StrictMode>,
);
