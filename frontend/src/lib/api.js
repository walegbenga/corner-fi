const BASE = "/api";

async function req(path, opts = {}) {
  const res = await fetch(`${BASE}${path}`, {
    credentials: "include", // send/receive the httpOnly SIWE session cookie
    headers: { "Content-Type": "application/json", ...(opts.headers || {}) },
    ...opts,
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.message || body.error || `Request failed: ${res.status}`);
  }
  return res.json();
}

export const api = {
  // --- auth (SIWE) ---
  nonce: () => req("/auth/nonce"),
  verify: (payload) => req("/auth/verify", { method: "POST", body: JSON.stringify(payload) }),
  logout: () => req("/auth/logout", { method: "POST" }),
  session: () => req("/auth/session"),

  // --- public data ---
  trending: () => req("/trending"),
  business: (id) => req(`/trending/${id}`),
  businesses: (params = {}) => {
    const qs = new URLSearchParams(params).toString();
    return req(`/businesses${qs ? `?${qs}` : ""}`);
  },
  market: (params = {}) => {
    const qs = new URLSearchParams(params).toString();
    return req(`/market${qs ? `?${qs}` : ""}`);
  },

  // --- wallet-owner-scoped actions (require a verified SIWE session) ---
  // NOTE: invest/reportRevenue/claim used to be here as backend calls. They're
  // gone — those are now direct wallet-signed contract calls, see lib/contracts.js.
  // This file keeps only what's still genuinely a backend concern: business
  // listing applications (not a financial action) and reads.
  apply: (payload) => req("/businesses/apply", { method: "POST", body: JSON.stringify(payload) }),
  portfolio: (wallet) => req(`/portfolio/${wallet}`),

  admin: {
    overview: () => req("/admin/overview"),
    businesses: (status) => req(`/admin/businesses${status ? `?status=${status}` : ""}`),
    approve: (id, payload) => req(`/admin/businesses/${id}/approve`, { method: "POST", body: JSON.stringify(payload || {}) }),
    reject: (id) => req(`/admin/businesses/${id}/reject`, { method: "POST" }),
    pause: (id) => req(`/admin/businesses/${id}/pause`, { method: "POST" }),
    unpause: (id) => req(`/admin/businesses/${id}/unpause`, { method: "POST" }),
    setCap: (id, investorCapUsd) =>
      req(`/admin/businesses/${id}/cap`, { method: "PATCH", body: JSON.stringify({ investorCapUsd }) }),
  },
};
