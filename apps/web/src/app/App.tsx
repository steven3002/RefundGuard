import { BrowserRouter, Route, Routes } from "react-router-dom";

export function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="*" element={<main><h1>RefundGuard</h1></main>} />
      </Routes>
    </BrowserRouter>
  );
}
