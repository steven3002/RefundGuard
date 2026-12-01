import "@rainbow-me/rainbowkit/styles.css";
import "./ui/theme.css";

import { RainbowKitProvider, lightTheme } from "@rainbow-me/rainbowkit";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";
import { createRoot } from "react-dom/client";
import { WagmiProvider } from "wagmi";

import { App } from "./app/App.js";
import { ErrorBoundary } from "./app/ErrorPages.js";
import { config } from "./wagmi.js";

const queryClient = new QueryClient();

// The wallet dialogs use the app's ink as their accent (white on ink is 18.88:1), replacing the default blue.
const walletTheme = lightTheme({ accentColor: "#111111", accentColorForeground: "#FFFFFF", borderRadius: "large", fontStack: "system" });

const container = document.getElementById("root");
if (!container) {
  throw new Error("Root element #root not found");
}

createRoot(container).render(
  <React.StrictMode>
    <WagmiProvider config={config}>
      <QueryClientProvider client={queryClient}>
        <RainbowKitProvider theme={walletTheme}>
          <ErrorBoundary>
            <App />
          </ErrorBoundary>
        </RainbowKitProvider>
      </QueryClientProvider>
    </WagmiProvider>
  </React.StrictMode>,
);
