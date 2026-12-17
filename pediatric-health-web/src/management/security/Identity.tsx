import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { gateway } from "../network/client";
import { subscribeWorkspaceChange } from "../state/workspaceChanges";
import { verifiedOperator, type Operator } from "./authority";
interface Identity {
  operator: Operator | null;
  checking: boolean;
  signIn: (username: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  revalidate: () => Promise<void>;
}
const IdentityContext = createContext<Identity>(null!);
export const useOperator = () => useContext(IdentityContext);
export function IdentityScope({ children }: { children: ReactNode }) {
  const [operator, setOperator] = useState<Operator | null>(null),
    [checking, setChecking] = useState(true);
  const generation = useRef(0),
    verifiedCredential = useRef<string | null>(null),
    entering = useRef(false);
  function clearIdentity() {
    generation.current++;
    gateway.identify(null);
    verifiedCredential.current = null;
    setOperator(null);
  }
  useEffect(() => {
    async function restoreIdentity() {
      clearIdentity();
      const owner = generation.current,
        credential = localStorage.getItem("sd_token");
      setChecking(Boolean(credential));
      if (!credential) return;
      try {
        const identity = verifiedOperator(
          await gateway.send("/api/auth/me", { credential }),
        );
        if (owner === generation.current) {
          gateway.identify(credential);
          verifiedCredential.current = credential;
          setOperator(identity);
        }
      } catch {
        if (
          owner === generation.current &&
          localStorage.getItem("sd_token") === credential
        )
          localStorage.removeItem("sd_token");
      } finally {
        if (owner === generation.current) setChecking(false);
      }
    }
    const changed = (event: StorageEvent) => {
      if (event.key === null || event.key === "sd_token")
        void restoreIdentity();
    };
    const expired = () => {
      const credential = verifiedCredential.current;
      clearIdentity();
      setChecking(false);
      if (credential && localStorage.getItem("sd_token") === credential)
        localStorage.removeItem("sd_token");
    };
    window.addEventListener("storage", changed);
    window.addEventListener("graduation-auth-expired", expired);
    void restoreIdentity();
    return () => {
      generation.current++;
      gateway.identify(null);
      window.removeEventListener("storage", changed);
      window.removeEventListener("graduation-auth-expired", expired);
    };
  }, []);
  useEffect(() => {
    if (!operator) return;
    let focusAt = 0;
    const refresh = () => { void revalidate().catch(() => {}); };
    const unsubscribe = subscribeWorkspaceChange(change => {
      if (change.kind === "access" && change.userId === operator.id) refresh();
    });
    const focus = () => {
      if (Date.now() - focusAt < 2000) return;
      focusAt = Date.now();
      refresh();
    };
    window.addEventListener("focus", focus);
    return () => {
      unsubscribe();
      window.removeEventListener("focus", focus);
    };
  }, [operator?.id]);
  async function signIn(username: string, password: string) {
    if (entering.current) return;
    entering.current = true;
    const owner = ++generation.current;
    try {
      const result = await gateway.send<{ access_token: string }>(
        "/api/auth/login",
        {
          method: "POST",
          credential: null,
          body: new URLSearchParams({ username: username.trim(), password }),
        },
      );
      if (!result.access_token) throw new Error("Invalid login response");
      const identity = verifiedOperator(
        await gateway.send("/api/auth/me", { credential: result.access_token }),
      );
      if (owner !== generation.current) return;
      localStorage.setItem("sd_token", result.access_token);
      verifiedCredential.current = result.access_token;
      gateway.identify(result.access_token);
      setOperator(identity);
    } finally {
      entering.current = false;
    }
  }
  async function signOut() {
    const credential = verifiedCredential.current;
    clearIdentity();
    setChecking(false);
    if (credential && localStorage.getItem("sd_token") === credential)
      localStorage.removeItem("sd_token");
    if (!credential) return;
    const sessions = await gateway.send<{ id: number; is_current: boolean }[]>(
      "/api/auth/sessions",
      { credential },
    );
    const own = sessions.find((session) => session.is_current);
    if (own)
      await gateway.send(`/api/auth/sessions/${own.id}/revoke`, {
        method: "POST",
        credential,
      });
  }
  async function revalidate() {
    const owner = generation.current;
    const identity = verifiedOperator(await gateway.send("/api/auth/me"));
    if (owner === generation.current) setOperator(identity);
  }
  return (
    <IdentityContext.Provider
      value={{ operator, checking, signIn, signOut, revalidate }}
    >
      {children}
    </IdentityContext.Provider>
  );
}
