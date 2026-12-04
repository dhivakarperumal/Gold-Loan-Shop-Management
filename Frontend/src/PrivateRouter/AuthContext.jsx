import React, { createContext, useContext, useEffect, useState } from "react";
import { clearApiResponseCache } from "../api";

const INACTIVITY_TIMEOUT = 300000;
const LAST_ACTIVITY_KEY = "auth:lastActivity";
const AUTH_STORAGE_KEYS = ["user", "token"];
const ACTIVITY_EVENTS = [
  "mousemove",
  "mousedown",
  "click",
  "keydown",
  "scroll",
  "touchstart"
];

const clearAuthStorage = () => {
  clearApiResponseCache();
  AUTH_STORAGE_KEYS.forEach((key) => {
    localStorage.removeItem(key);
    sessionStorage.removeItem(key);
  });
  localStorage.removeItem(LAST_ACTIVITY_KEY);
};

export const AuthContext = createContext();

export const useAuth = () => useContext(AuthContext);

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loginOpen, setLoginOpen] = useState(false);

  useEffect(() => {
    const storedUser = localStorage.getItem("user");
    const token = localStorage.getItem("token");

    if (storedUser && token) {
      let parsedUser;
      try {
        parsedUser = JSON.parse(storedUser);
      } catch {
        clearAuthStorage();
      }

      if (parsedUser) {
        const lastActivity = Number(localStorage.getItem(LAST_ACTIVITY_KEY));

        if (
          lastActivity &&
          Date.now() - lastActivity >= INACTIVITY_TIMEOUT
        ) {
          clearAuthStorage();
          window.location.hash = "#/login";
        } else {
          if (!lastActivity) {
            localStorage.setItem(LAST_ACTIVITY_KEY, String(Date.now()));
          }
          setUser(parsedUser);
        }
      } else {
        clearAuthStorage();
      }
    } else {
      clearAuthStorage();
    }

    setLoading(false);
  }, []);

  const login = (userData, token) => {
    clearApiResponseCache();
    setUser(userData);
    localStorage.setItem("user", JSON.stringify(userData));
    localStorage.setItem("token", token);
    localStorage.setItem(LAST_ACTIVITY_KEY, String(Date.now()));
  };

  const logout = () => {
    setUser(null);
    clearAuthStorage();
  };

  useEffect(() => {
    if (!user || !localStorage.getItem("token")) {
      return undefined;
    }

    let lastActivity = Number(localStorage.getItem(LAST_ACTIVITY_KEY));
    if (!lastActivity) {
      lastActivity = Date.now();
      localStorage.setItem(LAST_ACTIVITY_KEY, String(lastActivity));
    }

    let inactivityTimer;
    const scheduleLogout = () => {
      window.clearTimeout(inactivityTimer);
      const remaining = INACTIVITY_TIMEOUT - (Date.now() - lastActivity);

      if (remaining <= 0) {
        const sharedActivity = Number(localStorage.getItem(LAST_ACTIVITY_KEY));
        if (sharedActivity > lastActivity) {
          lastActivity = sharedActivity;
          scheduleLogout();
          return;
        }

        setUser(null);
        clearAuthStorage();
        window.location.hash = "#/login";
        return;
      }

      inactivityTimer = window.setTimeout(scheduleLogout, remaining);
    };

    const recordActivity = () => {
      lastActivity = Date.now();
      localStorage.setItem(LAST_ACTIVITY_KEY, String(lastActivity));
      scheduleLogout();
    };

    const handleStorage = (event) => {
      if (event.key === LAST_ACTIVITY_KEY && event.newValue) {
        const sharedActivity = Number(event.newValue);
        if (sharedActivity > lastActivity) {
          lastActivity = sharedActivity;
          scheduleLogout();
        }
      } else if (
        (event.key === "user" || event.key === "token") &&
        !event.newValue
      ) {
        clearApiResponseCache();
        setUser(null);
        window.location.hash = "#/login";
      }
    };

    ACTIVITY_EVENTS.forEach((eventName) => {
      window.addEventListener(eventName, recordActivity, { passive: true });
    });
    window.addEventListener("storage", handleStorage);
    scheduleLogout();

    return () => {
      window.clearTimeout(inactivityTimer);
      ACTIVITY_EVENTS.forEach((eventName) => {
        window.removeEventListener(eventName, recordActivity);
      });
      window.removeEventListener("storage", handleStorage);
    };
  }, [user]);

  // Map user data for Header/Sidebar compatibility
  const profileName = user?.username || user?.name || "Admin";
  const role = user?.role || "admin";
  const email = user?.email || "";
  const phone = user?.phone || "";

  return (
    <AuthContext.Provider
      value={{
        user,
        setUser,
        login,
        logout,
        loading,
        loginOpen,
        setLoginOpen,
        profileName,
        role,
        email,
        phone
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};