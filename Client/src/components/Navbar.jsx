import { useState, useRef, useEffect } from "react";
import { NavLink, useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import {
  fetchGoalNotifications,
  markAllGoalNotificationsRead,
  markGoalNotificationRead,
} from "../api/goals";
import { TargetIcon } from "./Icons";
import "./Navbar.css";

const NAV_LINKS = [
  { to: "/dashboard", label: "Dashboard" },
  { to: "/activity",  label: "Activity"  },
  { to: "/goals",     label: "Goals"     },
  { to: "/settings",  label: "Settings"  },
];

const Navbar = () => {
  const { user, isAuthenticated, logout, loginWithGitHub } = useAuth();
  const navigate = useNavigate();

  const [menuOpen, setMenuOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifications, setNotifications] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [notifLoading, setNotifLoading] = useState(false);
  const menuRef = useRef(null);
  const notifRef = useRef(null);

  // close dropdowns when clicking outside
  useEffect(() => {
    const handler = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) {
        setMenuOpen(false);
      }
      if (notifRef.current && !notifRef.current.contains(e.target)) {
        setNotifOpen(false);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  useEffect(() => {
    if (!isAuthenticated) return;
    let active = true;
    fetchGoalNotifications(20)
      .then((res) => {
        if (!active) return;
        setNotifications(res.notifications);
        setUnreadCount(res.unreadCount);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [isAuthenticated, user?.notifications]);

  const handleToggleNotifications = async () => {
    const nextOpen = !notifOpen;
    setNotifOpen(nextOpen);
    setMenuOpen(false);
    if (nextOpen) {
      setNotifLoading(true);
      try {
        const res = await fetchGoalNotifications(20);
        setNotifications(res.notifications);
        setUnreadCount(res.unreadCount);
      } catch {
        // silent fallback
      } finally {
        setNotifLoading(false);
      }
    }
  };

  const handleOpenNotification = async (item) => {
    if (!item.readAt) {
      setNotifications((prev) =>
        prev.map((n) => (n._id === item._id ? { ...n, readAt: new Date().toISOString() } : n))
      );
      setUnreadCount((c) => Math.max(0, c - 1));
      markGoalNotificationRead(item._id).catch(() => {});
    }
    setNotifOpen(false);
    navigate("/goals");
  };

  const handleMarkAllRead = async () => {
    setNotifications((prev) => prev.map((n) => ({ ...n, readAt: n.readAt || new Date().toISOString() })));
    setUnreadCount(0);
    await markAllGoalNotificationsRead().catch(() => {});
  };

  const handleLogout = async () => {
    setMenuOpen(false);
    await logout();
    navigate("/");
  };

  return (
    <header className="navbar">
      <div className="navbar__inner page">
        <NavLink to="/" className="navbar__brand">DashX</NavLink>

        {isAuthenticated && (
          <nav className="navbar__links">
            {NAV_LINKS.map((link) => (
              <NavLink
                key={link.to}
                to={link.to}
                className={({ isActive }) =>
                  isActive ? "navbar__link navbar__link--active" : "navbar__link"
                }
              >
                {link.label}
              </NavLink>
            ))}
          </nav>
        )}

        <div className="navbar__actions">
          {isAuthenticated ? (
            <>
              <div className="navbar__notif-wrap" ref={notifRef}>
                <button
                  className="navbar__icon-btn"
                  aria-label="Notifications"
                  aria-expanded={notifOpen}
                  onClick={handleToggleNotifications}
                  type="button"
                >
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                    <path d="M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" strokeLinecap="round" strokeLinejoin="round" />
                    <path d="M13.73 21a2 2 0 0 1-3.46 0" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                  {unreadCount > 0 && user?.notifications !== false && (
                    <span className="navbar__notif-badge" aria-label={`${unreadCount} unread notifications`}>
                      {unreadCount > 9 ? "9+" : unreadCount}
                    </span>
                  )}
                </button>

                {notifOpen && (
                  <div className="navbar__dropdown navbar__notif-dropdown">
                    <div className="navbar__notif-header">
                      <span className="navbar__dropdown-name">Notifications</span>
                      {unreadCount > 0 && (
                        <button
                          type="button"
                          className="btn btn--ghost navbar__notif-mark-all"
                          onClick={handleMarkAllRead}
                        >
                          Mark all read
                        </button>
                      )}
                    </div>
                    <div className="navbar__dropdown-divider" />

                    {user?.notifications === false ? (
                      <div className="navbar__notif-empty">
                        <p className="body-md">Goal notifications are turned off.</p>
                        <button
                          type="button"
                          className="btn btn--ghost"
                          onClick={() => {
                            setNotifOpen(false);
                            navigate("/settings");
                          }}
                        >
                          Enable in Settings
                        </button>
                      </div>
                    ) : notifLoading && notifications.length === 0 ? (
                      <p className="body-md navbar__notif-empty">Loading notifications…</p>
                    ) : notifications.length === 0 ? (
                      <p className="body-md navbar__notif-empty">
                        No goal notifications yet. Updates appear when goals start, approach deadlines, or finish.
                      </p>
                    ) : (
                      <ul className="navbar__notif-list">
                        {notifications.map((item) => (
                          <li key={item._id}>
                            <button
                              type="button"
                              className={`navbar__notif-item ${item.readAt ? "" : "is-unread"}`}
                              onClick={() => handleOpenNotification(item)}
                            >
                              <div className="navbar__notif-item-top">
                                <span className="navbar__notif-title">{item.title}</span>
                                {!item.readAt && <span className="navbar__notif-dot" />}
                              </div>
                              <p className="navbar__notif-msg">{item.message}</p>
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </div>

              {/* Avatar with dropdown — clicking opens menu, NOT logout */}
              <div className="navbar__avatar-wrap" ref={menuRef}>
                <button
                  className="navbar__avatar"
                  onClick={() => setMenuOpen((o) => !o)}
                  aria-label="Account menu"
                  aria-expanded={menuOpen}
                  type="button"
                >
                  {user?.avatar
                    ? <img src={user.avatar} alt={user.githubUsername} />
                    : <span>{user?.githubUsername?.[0]?.toUpperCase() || "?"}</span>
                  }
                </button>

                {menuOpen && (
                  <div className="navbar__dropdown">
                    <div className="navbar__dropdown-header">
                      <p className="navbar__dropdown-name">@{user?.githubUsername}</p>
                      {user?.email && <p className="navbar__dropdown-email">{user.email}</p>}
                    </div>

                    <div className="navbar__dropdown-divider" />

                    <button
                      className="navbar__dropdown-item"
                      onClick={() => { setMenuOpen(false); navigate("/settings"); }}
                      type="button"
                    >
                      <SettingsIcon /> Settings
                    </button>

                    <button
                      className="navbar__dropdown-item"
                      onClick={() => { setMenuOpen(false); navigate("/dashboard"); }}
                      type="button"
                    >
                      <DashboardIcon /> Dashboard
                    </button>

                    <button
                      className="navbar__dropdown-item"
                      onClick={() => { setMenuOpen(false); navigate("/goals"); }}
                      type="button"
                    >
                      <TargetIcon width={15} height={15} /> Goals
                    </button>

                    <div className="navbar__dropdown-divider" />

                    <button
                      className="navbar__dropdown-item navbar__dropdown-item--danger"
                      onClick={handleLogout}
                      type="button"
                    >
                      <LogoutIcon /> Log out
                    </button>
                  </div>
                )}
              </div>
            </>
          ) : (
            <button className="btn btn--primary" onClick={loginWithGitHub}>
              Get Started
            </button>
          )}
        </div>
      </div>
    </header>
  );
};

const SettingsIcon = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
    <circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" strokeLinecap="round" strokeLinejoin="round"/>
  </svg>
);

const DashboardIcon = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
    <rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>
  </svg>
);

const LogoutIcon = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
    <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" strokeLinecap="round" strokeLinejoin="round"/>
    <polyline points="16 17 21 12 16 7" strokeLinecap="round" strokeLinejoin="round"/>
    <line x1="21" y1="12" x2="9" y2="12" strokeLinecap="round"/>
  </svg>
);

export default Navbar;