import React from "react";
import ReactDOM from "react-dom/client";
import App from "./app/App";
import { pwaUpdater } from "./core/platform/pwaUpdater";
import "./shared/styles/global.css";

if (location.protocol === "http:" || location.protocol === "https:") pwaUpdater.start();
if (import.meta.env.MODE === "auth-test") void import("./core/platform/firebaseCore");

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
