import { useState } from "react";
import { useNavigate, NavLink } from "react-router-dom";
import {
  LayoutDashboard,
  Users,
  FolderKanban,
  CreditCard,
  Settings,
  Activity,
  LogOut,
  Search,
  Bell
} from "lucide-react";

import "../styles/Dashboard.css";
import { useTenant } from "../hooks/useTenant";


function Dashboard() {
  const navigate = useNavigate();

  const [showProfile, setShowProfile] = useState(false);

  const { tenant } = useTenant();

  const companyName = tenant?.companyName || "TenantOS";
  const primaryColor = tenant?.branding?.primaryColor || "#315bea";

  const handleLogout = () => {
    navigate("/login");
  };

  return (
    <div className="dashboard-container">

      <aside className="dashboard-sidebar">
        <div
  className="dashboard-brand"
  style={{ color: primaryColor }}
>
  {companyName}
</div>

        <p className="sidebar-title">Workspace</p>

        <NavLink to="/dashboard" className="sidebar-link">
          <LayoutDashboard size={19} />
          Dashboard
        </NavLink>

       <NavLink to="/users" className="sidebar-link">
  <Users size={19} />
  Users
</NavLink>
       <NavLink to="/projects" className="sidebar-link">
  <FolderKanban size={19} />
  Projects
</NavLink>

        <p className="sidebar-title">Management</p>

       <NavLink to="/billing" className="sidebar-link">
  <CreditCard size={19} />
  Billing
</NavLink>
        <NavLink to="/settings" className="sidebar-link">
  <Settings size={19} />
  Settings
</NavLink>
        <button className="logout-button" onClick={handleLogout}>
          <LogOut size={18} />
          {" "}Logout
        </button>
      </aside>

      <main className="dashboard-main">

        <header className="dashboard-navbar">
          <h3>Dashboard</h3>

          <div className="navbar-actions">
  <div className="search-box">
    <Search size={18} />
    <input type="text" placeholder="Search..." />
  </div>

  <button className="notification-button" type="button">
    <Bell size={20} />
  </button>

  
<div className="profile-menu">
  <button
    className="dashboard-profile"
    onClick={() => setShowProfile(!showProfile)}
  >
    <div className="profile-avatar">A</div>
    <span>Admin</span>
  </button>

  {showProfile && (
    <div className="profile-dropdown">
      <p>Admin Profile</p>

      <button onClick={() => navigate("/settings")}>
        Account Settings
      </button>

      <button onClick={handleLogout}>
        Logout
      </button>
    </div>
  )}
</div>
</div>
        </header>

        <section className="dashboard-content">

          <div className="dashboard-heading">
           <h1>Welcome to {companyName}!</h1>
            <p>Here is what's happening in your workspace today.</p>
          </div>

          <div className="dashboard-stats">

            <div className="stat-card">
              <p>Total Users</p>
              <h2>120</h2>
            </div>

            <div className="stat-card">
              <p>Active Projects</p>
              <h2>18</h2>
            </div>

            <div className="stat-card">
              <p>Total Revenue</p>
              <h2>$12,500</h2>
            </div>

            <div className="stat-card">
              <p>Recent Activity</p>
              <h2>32</h2>
            </div>

          </div>

          <div className="activity-card">
            <h2>Recent Activity</h2>

            <div className="activity-item">
              <Activity size={19} />
              New user joined the workspace
            </div>

            <div className="activity-item">
              <Activity size={19} />
              New project created successfully
            </div>

            <div className="activity-item">
              <Activity size={19} />
              Workspace settings updated
            </div>

          </div>

        </section>
      </main>
    </div>
  );
}

export default Dashboard;

