import { useCallback, useEffect, useState } from "react";
import { api } from "./api.js";

/**
 * Real Sign-In With Ethereum (SIWE) wallet auth, using whatever EIP-1193
 * provider the browser injects (Coinbase Wallet, MetaMask, etc.) — no private
 * keys touch this app, and no "fake address" fallback: if there's no wallet
 * extension, connect() surfaces that clearly instead of pretending to log in.
 *
 * Flow: fetch a one-time nonce from the backend -> build a SIWE message ->
 * ask the wallet to sign it (personal_sign) -> POST to /api/auth/verify,
 * which sets an httpOnly session cookie tying the backend session to that
 * verified address. Every state-changing request after this relies on that
 * cookie, not on any address the frontend sends in a request body.
 */
export function useWallet() {
  const [wallet, setWallet] = useState(null);
  const [error, setError] = useState(null);
  const [connecting, setConnecting] = useState(false);

  const refreshSession = useCallback(() => {
    api.session().then((s) => setWallet(s.wallet)).catch(() => setWallet(null));
  }, []);

  useEffect(() => { refreshSession(); }, [refreshSession]);

  const connect = useCallback(async () => {
    setError(null);
    if (!window.ethereum) {
      setError("No wallet found. Install Coinbase Wallet or MetaMask to continue.");
      return null;
    }
    setConnecting(true);
    try {
      const [address] = await window.ethereum.request({ method: "eth_requestAccounts" });
      const chainIdHex = await window.ethereum.request({ method: "eth_chainId" });
      const { nonce } = await api.nonce();

      const message = buildSiweMessage({
        domain: window.location.host,
        address,
        uri: window.location.origin,
        chainId: parseInt(chainIdHex, 16),
        nonce,
      });

      const signature = await window.ethereum.request({
        method: "personal_sign",
        params: [messageToHex(message), address],
      });

      const result = await api.verify({ message, signature });
      setWallet(result.wallet);
      return result.wallet;
    } catch (err) {
      setError(err.message || "Wallet connection failed");
      return null;
    } finally {
      setConnecting(false);
    }
  }, []);

  const disconnect = useCallback(async () => {
    await api.logout().catch(() => {});
    setWallet(null);
  }, []);

  return { wallet, connect, disconnect, connecting, error };
}

function buildSiweMessage({ domain, address, uri, chainId, nonce }) {
  const issuedAt = new Date().toISOString();
  return `${domain} wants you to sign in with your Ethereum account:
${address}

Sign in to CornerFi. This request will not trigger a blockchain transaction or cost any gas.

URI: ${uri}
Version: 1
Chain ID: ${chainId}
Nonce: ${nonce}
Issued At: ${issuedAt}`;
}

function messageToHex(message) {
  const bytes = new TextEncoder().encode(message);
  return "0x" + Array.from(bytes).map((b) => b.toString(16).padStart(2, "0")).join("");
}
