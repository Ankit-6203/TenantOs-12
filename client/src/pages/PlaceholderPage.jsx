
import { useLocation, Link } from "react-router-dom";

function PlaceholderPage() {
  const location = useLocation();

  const pageName =
    location.pathname.replace("/", "").replace(/^./, (char) =>
      char.toUpperCase()
    );

  return (
    <div style={{ padding: "40px", fontFamily: "Arial" }}>
      <h1>{pageName} Page</h1>

      <p>
        Welcome to the {pageName} section of TenantOS.
      </p>

      <Link to="/dashboard">
        Back to Dashboard
      </Link>
    </div>
  );
}

export default PlaceholderPage;
