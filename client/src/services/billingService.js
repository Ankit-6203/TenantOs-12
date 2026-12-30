import api from "./api.js";

export async function getBillingSubscription() {
  const response = await api.get("/billing/subscription");
  return response.data;
}

export async function getBillingUsage() {
  const response = await api.get("/billing/usage");
  return response.data;
}

export async function getBillingUsageHistory(params = {}) {
  const response = await api.get("/billing/usage/history", { params });
  return response.data;
}

export async function createBillingCheckoutSession(plan = "pro") {
  const response = await api.post("/billing/checkout-session", { plan });
  return response.data;
}

export async function createBillingPortalSession() {
  const response = await api.post("/billing/portal-session", {});
  return response.data;
}
