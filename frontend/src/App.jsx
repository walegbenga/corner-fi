import { BrowserRouter, Routes, Route } from "react-router-dom";
import Nav from "./components/Nav.jsx";
import WelcomeTour from "./components/WelcomeTour.jsx";
import Home from "./pages/Home.jsx";
import BusinessDetail from "./pages/BusinessDetail.jsx";
import Portfolio from "./pages/Portfolio.jsx";
import Apply from "./pages/Apply.jsx";
import Admin from "./pages/Admin.jsx";
import Market from "./pages/Market.jsx";

export default function App() {
  return (
    <BrowserRouter>
      <WelcomeTour />
      <Nav />
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/corner/:id" element={<BusinessDetail />} />
        <Route path="/portfolio" element={<Portfolio />} />
        <Route path="/market" element={<Market />} />
        <Route path="/apply" element={<Apply />} />
        <Route path="/admin" element={<Admin />} />
      </Routes>
    </BrowserRouter>
  );
}
