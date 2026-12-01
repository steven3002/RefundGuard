import { Suspense, lazy } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";

import { ActivityPage } from "../features/activity/ActivityPage.js";
import { ChatPage } from "../features/chat/ChatPage.js";
import { MerchantConsole } from "../features/console/MerchantConsole.js";
import { Dashboard } from "../features/dashboard/Dashboard.js";
import { ShopPage } from "../features/shop/ShopPage.js";
import { Landing } from "../features/landing/Landing.js";
import { Layout } from "./Layout.js";

// The states preview exists only in development; the production build leaves it out entirely.
const StatesPreview = import.meta.env.DEV ? lazy(() => import("../features/preview/StatesPreview.js").then((m) => ({ default: m.StatesPreview }))) : null;

export function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<Landing />} />
          <Route path="shop" element={<ShopPage />} />
          <Route path="chat" element={<ChatPage />} />
          <Route path="owner" element={<Dashboard />} />
          <Route path="owner/approvals" element={<MerchantConsole />} />
          <Route path="owner/activity" element={<ActivityPage />} />
          {StatesPreview && (
            <Route
              path="dev/states"
              element={
                <Suspense fallback={null}>
                  <StatesPreview />
                </Suspense>
              }
            />
          )}
          {/* Older links (README, video) keep working. */}
          <Route path="merchant" element={<Navigate to="/owner/approvals" replace />} />
          <Route path="dashboard" element={<Navigate to="/owner" replace />} />
          <Route path="*" element={<p className="mx-auto max-w-page px-4 py-10 sm:px-8">Page not found.</p>} />
        </Route>
      </Routes>
    </BrowserRouter>
  );
}
