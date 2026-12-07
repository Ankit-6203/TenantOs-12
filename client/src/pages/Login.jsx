
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Eye, EyeOff, Building2 } from "lucide-react";
import { useTenant } from "../hooks/useTenant";
import "../styles/Login.css";

function Login() {
  const [showPassword, setShowPassword] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");

  const navigate = useNavigate();
  const { tenant } = useTenant();

  const companyName = tenant?.companyName || "TenantOS";
  const primaryColor = tenant?.branding?.primaryColor || "#315bea";
  const logo = tenant?.branding?.logo;

  const handleLogin = (e) => {
    e.preventDefault();
    setError("");

    if (!email.trim()) {
      setError("Please enter your email address.");
      return;
    }

    if (password.length < 6) {
      setError("Password must be at least 6 characters.");
      return;
    }

    // Demo navigation only. Real authentication
    // will be connected with the backend later.
    navigate("/dashboard");
  };

  return (
    <div className="login-container">
      <div className="login-card">

        <div className="login-logo">
          {logo ? (
            <img src={logo} alt="Company Logo" />
          ) : (
            <Building2 size={32} />
          )}
        </div>

        <h1>{companyName}</h1>

        <p className="login-subtitle">
          Welcome back! Sign in to your workspace.
        </p>

        <form onSubmit={handleLogin}>
          <label>Email Address</label>

          <input
            type="email"
            placeholder="Enter your email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />

          <label>Password</label>

          <div className="password-box">
            <input
              type={showPassword ? "text" : "password"}
              placeholder="Enter your password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />

            <button
              type="button"
              className="eye-button"
              onClick={() => setShowPassword(!showPassword)}
            >
              {showPassword ? <EyeOff size={20} /> : <Eye size={20} />}
            </button>
          </div>

          {error && (
            <p style={{ color: "red", fontSize: "13px" }}>
              {error}
            </p>
          )}

          <div className="login-options">
            <label className="remember">
              <input type="checkbox" />
              Remember me
            </label>

            <a href="#forgot-password">
              Forgot password?
            </a>
          </div>

          <button
            type="submit"
            className="login-button"
            style={{ backgroundColor: primaryColor }}
          >
            Sign In
          </button>
        </form>

        <p className="login-footer">
          © 2026 {companyName}. All rights reserved.
        </p>

      </div>
    </div>
  );
}

export default Login;

