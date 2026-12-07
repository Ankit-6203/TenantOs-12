
import { useTenant } from "../hooks/useTenant";

function TenantStatus() {
  const { loading, error } = useTenant();

  if (loading) {
    return (
      <div style={{ textAlign: "center", padding: "80px" }}>
        <h2>Loading TenantOS...</h2>
        <p>Please wait while we load your company details.</p>
      </div>
    );
  }

  if (error) {
    return (
      <div style={{ textAlign: "center", padding: "80px" }}>
        <h2>Tenant Not Found</h2>
        <p>{error}</p>
        <p>Please check your website address.</p>
      </div>
    );
  }

  return null;
}

export default TenantStatus;

