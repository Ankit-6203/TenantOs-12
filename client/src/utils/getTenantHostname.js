function getTenantHostname() {
  const hostname = window.location.hostname.toLowerCase();

  // Local development: acme.localhost
  if (hostname.endsWith(".localhost")) {
    return hostname;
  }

  // Production: acme.tenantos.com
  if (hostname.endsWith(".tenantos.com")) {
    const subdomain = hostname.replace(".tenantos.com", "");

    if (subdomain === "www" || subdomain === "app") {
      return null;
    }

    return hostname;
  }

  // Main website or unsupported hostname
  return null;
}

export default getTenantHostname;