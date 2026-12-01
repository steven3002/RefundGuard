import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";

import { ChatPage } from "../features/chat/ChatPage.js";
import { MerchantConsole } from "../features/console/MerchantConsole.js";
import { Dashboard } from "../features/dashboard/Dashboard.js";
import { ShopPage } from "../features/shop/ShopPage.js";
import { Layout } from "./Layout.js";

export function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<div className="legacy"><ShopPage /></div>} />
          <Route path="shop" element={<div className="legacy"><ShopPage /></div>} />
          <Route path="chat" element={<div className="legacy"><ChatPage /></div>} />
          <Route path="owner" element={<div className="legacy"><Dashboard /></div>} />
          <Route path="owner/approvals" element={<div className="legacy"><MerchantConsole /></div>} />
          <Route path="owner/activity" element={<div className="legacy"><Dashboard /></div>} />
          {/* Older links (README, video) keep working. */}
          <Route path="merchant" element={<Navigate to="/owner/approvals" replace />} />
          <Route path="dashboard" element={<Navigate to="/owner" replace />} />
          <Route path="*" element={<p className="mx-auto max-w-page px-4 py-10 sm:px-8">Page not found.</p>} />
        </Route>
      </Routes>
    </BrowserRouter>
  );
}
