import { BrowserRouter, Route, Routes } from "react-router-dom";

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
          <Route index element={<ShopPage />} />
          <Route path="chat" element={<ChatPage />} />
          <Route path="merchant" element={<MerchantConsole />} />
          <Route path="dashboard" element={<Dashboard />} />
          <Route path="*" element={<p>Page not found.</p>} />
        </Route>
      </Routes>
    </BrowserRouter>
  );
}
