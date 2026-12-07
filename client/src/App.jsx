
import {
  BrowserRouter,
  Routes,
  Route,
  Navigate
} from "react-router-dom";

import Login from "./pages/Login";
import Dashboard from "./pages/Dashboard";
import PlaceholderPage from "./pages/PlaceholderPage";
import TenantStatus from "./pages/TenantStatus";

import { TenantProvider } from "./context/TenantContext";

function App() {
  return (
    <TenantProvider>
      <BrowserRouter>

        <TenantStatus />

        <Routes>
          <Route path="/" element={<Login />} />
          <Route path="/login" element={<Login />} />

          <Route path="/dashboard" element={<Dashboard />} />

          <Route path="/users" element={<PlaceholderPage />} />
          <Route path="/projects" element={<PlaceholderPage />} />
          <Route path="/billing" element={<PlaceholderPage />} />
          <Route path="/settings" element={<PlaceholderPage />} />

          <Route path="*" element={<Navigate to="/" />} />
        </Routes>

      </BrowserRouter>
    </TenantProvider>
  );
}

export default App;
