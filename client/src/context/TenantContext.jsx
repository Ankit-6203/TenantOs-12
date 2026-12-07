import { createContext, useEffect, useState } from "react";
import getTenantHostname from "../utils/getTenantHostname";
import { resolveTenant } from "../services/tenantService";

const TenantContext = createContext(null);

export default TenantContext;

export function TenantProvider({ children }) {
  const [tenant, setTenant] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    async function loadTenant() {
      const hostname = getTenantHostname();

      if (!hostname) {
        setError("No tenant found for this website.");
        setLoading(false);
        return;
      }

      try {
        const result = await resolveTenant(hostname);

        if (!result.success || !result.data) {
          throw new Error(result.message || "Tenant not found.");
        }

        setTenant(result.data);
        setError("");
      } catch (err) {
        console.error("Tenant loading failed:", err);

        setError(
          err.response?.data?.message ||
          err.message ||
          "Unable to load tenant."
        );
      } finally {
        setLoading(false);
      }
    }

    loadTenant();
  }, []);

  return (
    <TenantContext.Provider value={{ tenant, loading, error }}>
      {children}
    </TenantContext.Provider>
  );
}