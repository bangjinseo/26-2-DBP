import React from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { Toast } from "./components";
import "./styles.css";
createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <Toast>
      <App />
    </Toast>
  </React.StrictMode>,
);
