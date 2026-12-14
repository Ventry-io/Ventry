"use client";

import { type MouseEvent, useCallback, useEffect, useRef, useState } from "react";
import { isNotificationStreamLive, useNotificationStream } from "./useNotificationStream";
import Badge from "@mui/material/Badge";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Chip from "@mui/material/Chip";
import CircularProgress from "@mui/material/CircularProgress";
import Divider from "@mui/material/Divider";
import IconButton from "@mui/material/IconButton";
import Paper from "@mui/material/Paper";
import Popover from "@mui/material/Popover";
import Tab from "@mui/material/Tab";
import Tabs from "@mui/material/Tabs";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import CloseIcon from "@mui/icons-material/Close";
import MarkEmailReadOutlinedIcon from "@mui/icons-material/MarkEmailReadOutlined";
import MarkEmailUnreadOutlinedIcon from "@mui/icons-material/MarkEmailUnreadOutlined";
import NotificationsIcon from "@mui/icons-material/Notifications";
import Link from "next/link";

type NotificationType = "COMMENT" | "EVENT" | "COMMUNITY" | "SYSTEM";

interface Notification {
  id: string;
  type: NotificationType;
  title: string;
  body: string | null;
  link: string | null;
  read: boolean;
  createdAt: string;
}

const TABS: { label: string; value: NotificationType | "ALL" }[] = [
  { label: "All", value: "ALL" },
  { label: "Comments", value: "COMMENT" },
  { label: "Events", value: "EVENT" },
  { label: "Community", value: "COMMUNITY" },
  { label: "System", value: "SYSTEM" },
];

// Fallback only: new notifications arrive live through useNotificationStream.
const POLL_INTERVAL_MS = 60_000;
const PAGE_SIZE = 20;

interface Page {
  notifications: Notification[];
  nextCursor: string | null;
  unreadCount: number;
}

export default function NotificationBell() {
  const [anchorEl, setAnchorEl] = useState<HTMLButtonElement | null>(null);
  const [list, setList] = useState<{ items: Notification[]; nextCursor: string | null }>({ items: [], nextCursor: null });
  const [unreadCount, setUnreadCount] = useState(0);
  const [tab, setTab] = useState<NotificationType | "ALL">("ALL");
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  // Bumped by every refresh; responses from an older filter or refresh are dropped.
  const requestRef = useRef(0);
  const notifications = list.items;

  const fetchPage = useCallback(
    async (cursor?: string): Promise<Page | null> => {
      const params = new URLSearchParams({ limit: String(PAGE_SIZE) });
      if (tab !== "ALL") params.set("type", tab);
      if (unreadOnly) params.set("unread", "1");
      if (cursor) params.set("cursor", cursor);
      try {
        const res = await fetch(`/api/notifications?${params}`);
        return res.ok ? ((await res.json()) as Page) : null;
      } catch {
        return null; // offline: keep showing what we have
      }
    },
    [tab, unreadOnly],
  );

  const refresh = useCallback(() => {
    const request = ++requestRef.current;
    return fetchPage().then((page) => {
      if (!page || request !== requestRef.current) return;
      setUnreadCount(page.unreadCount);
      setList((prev) => {
        // Keep older pages the user already loaded, so a live update does not collapse the list.
        const ids = new Set(page.notifications.map((n) => n.id));
        const last = page.notifications.at(-1);
        const older = page.nextCursor && last
          ? prev.items.filter((n) => !ids.has(n.id) && n.createdAt < last.createdAt)
          : [];
        return older.length > 0
          ? { items: [...page.notifications, ...older], nextCursor: prev.nextCursor }
          : { items: page.notifications, nextCursor: page.nextCursor };
      });
    });
  }, [fetchPage]);

  // New filter: drop the other filter's items before its first page arrives.
  const resetList = () => {
    setList({ items: [], nextCursor: null });
    setLoading(true);
  };

  useEffect(() => {
    void refresh().finally(() => setLoading(false));

    const timer = setInterval(() => {
      if (document.visibilityState === "visible" && !isNotificationStreamLive()) void refresh();
    }, POLL_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [refresh]);

  useNotificationStream(() => {
    void refresh();
  });

  const loadMore = async () => {
    if (!list.nextCursor || loadingMore) return;
    const request = requestRef.current;
    setLoadingMore(true);
    try {
      const page = await fetchPage(list.nextCursor);
      if (!page || request !== requestRef.current) return;
      setUnreadCount(page.unreadCount);
      setList((prev) => {
        const ids = new Set(prev.items.map((n) => n.id));
        return { items: [...prev.items, ...page.notifications.filter((n) => !ids.has(n.id))], nextCursor: page.nextCursor };
      });
    } finally {
      setLoadingMore(false);
    }
  };

  /** Runs a mutation; on failure the list is reloaded so the UI never shows state the server rejected. */
  const mutate = async (url: string, init: RequestInit, apply: () => void) => {
    try {
      const res = await fetch(url, init);
      if (res.ok) return apply();
    } catch {
      // fall through to resync
    }
    void refresh();
  };

  const setRead = (id: string, read: boolean) =>
    mutate(`/api/notifications/${id}/read`, { method: "PATCH", body: JSON.stringify({ read }) }, () => {
      setList((prev) => ({ ...prev, items: prev.items.map((n) => (n.id === id ? { ...n, read } : n)) }));
      setUnreadCount((c) => Math.max(0, c + (read ? -1 : 1)));
    });

  const openLink = (e: MouseEvent, link: string | null) => {
    setAnchorEl(null);
    // Next.js client navigation to the current page only changes the hash via pushState, which fires no
    // hashchange; dispatch it so deep-link handlers (e.g. EventPageContent) open and scroll to the target.
    if (!link) return;
    const url = new URL(link, window.location.href);
    if (!url.hash || url.pathname !== window.location.pathname) return;
    e.preventDefault();
    window.history.pushState(null, "", url.pathname + url.search + url.hash);
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  };

  const markAllRead = () =>
    mutate("/api/notifications/read-all", { method: "PATCH" }, () => {
      setList((prev) => ({ ...prev, items: prev.items.map((n) => ({ ...n, read: true })) }));
      setUnreadCount(0);
    });

  const clearAll = () => {
    if (!window.confirm("Delete all notifications? This cannot be undone.")) return;
    return mutate("/api/notifications", { method: "DELETE" }, () => {
      setList({ items: [], nextCursor: null });
      setUnreadCount(0);
    });
  };

  const deleteNotification = (id: string, wasUnread: boolean) =>
    mutate(`/api/notifications/${id}`, { method: "DELETE" }, () => {
      setList((prev) => ({ ...prev, items: prev.items.filter((n) => n.id !== id) }));
      if (wasUnread) setUnreadCount((c) => Math.max(0, c - 1));
    });

  const open = Boolean(anchorEl);

  return (
    <>
      <IconButton
        size="small"
        aria-label="Notifications"
        onClick={(e) => setAnchorEl(e.currentTarget)}
      >
        <Badge badgeContent={unreadCount || undefined} color="error" max={99}>
          <NotificationsIcon fontSize="small" />
        </Badge>
      </IconButton>

      <Popover
        open={open}
        anchorEl={anchorEl}
        onClose={() => setAnchorEl(null)}
        anchorOrigin={{ vertical: "bottom", horizontal: "right" }}
        transformOrigin={{ vertical: "top", horizontal: "right" }}
        PaperProps={{ sx: { width: 380, maxHeight: 520 } }}
      >
        <Box sx={{ px: 2, pt: 2, pb: 1, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 1 }}>
          <Typography variant="subtitle1" fontWeight={700}>
            Notifications
          </Typography>
          <Box sx={{ display: "flex", alignItems: "center", gap: 0.5 }}>
            <Chip
              size="small"
              label="Unread only"
              color={unreadOnly ? "primary" : "default"}
              variant={unreadOnly ? "filled" : "outlined"}
              onClick={() => { resetList(); setUnreadOnly((v) => !v); }}
              aria-pressed={unreadOnly}
            />
            {unreadCount > 0 && (
              <Button size="small" onClick={markAllRead} sx={{ fontSize: 12 }}>
                Mark all as read
              </Button>
            )}
            {notifications.length > 0 && (
              <Button size="small" color="error" onClick={clearAll} sx={{ fontSize: 12 }}>
                Clear all
              </Button>
            )}
          </Box>
        </Box>

        <Tabs
          value={tab}
          onChange={(_, v: NotificationType | "ALL") => { if (v !== tab) resetList(); setTab(v); }}
          variant="scrollable"
          scrollButtons="auto"
          sx={{ borderBottom: 1, borderColor: "divider", minHeight: 36 }}
          TabIndicatorProps={{ style: { height: 2 } }}
        >
          {TABS.map((t) => (
            <Tab
              key={t.value}
              label={t.label}
              value={t.value}
              sx={{ fontSize: 12, minHeight: 36, py: 0.5 }}
            />
          ))}
        </Tabs>

        <Box sx={{ overflowY: "auto", maxHeight: 360 }}>
          {loading && notifications.length === 0 ? (
            <Box sx={{ display: "flex", justifyContent: "center", py: 4 }}>
              <CircularProgress size={24} />
            </Box>
          ) : notifications.length === 0 ? (
            <Typography variant="body2" color="text.secondary" sx={{ p: 3, textAlign: "center" }}>
              {unreadOnly ? "No unread notifications" : "No notifications"}
            </Typography>
          ) : (
            notifications.map((n, i) => (
              <Paper key={n.id} elevation={0} square>
                {i > 0 && <Divider />}
                <Box
                  sx={{
                    px: 2,
                    py: 1.5,
                    display: "flex",
                    gap: 1,
                    bgcolor: n.read ? "transparent" : "action.hover",
                    position: "relative",
                    cursor: "pointer",
                    "&:hover": { bgcolor: "action.selected" },
                  }}
                  onClick={() => !n.read && setRead(n.id, true)}
                >
                  {!n.read && (
                    <Box
                      sx={{
                        width: 8,
                        height: 8,
                        borderRadius: "50%",
                        bgcolor: "primary.main",
                        mt: 0.75,
                        flexShrink: 0,
                      }}
                    />
                  )}
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    {n.link ? (
                      // Stretched link: ::after covers the whole row, so any click opens the target.
                      <Box
                        component={Link}
                        href={n.link}
                        onClick={(e: MouseEvent) => openLink(e, n.link)}
                        sx={{
                          textDecoration: "none",
                          color: "inherit",
                          "&::after": { content: '""', position: "absolute", inset: 0 },
                        }}
                      >
                        <Typography variant="body2" fontWeight={n.read ? 400 : 600} noWrap>
                          {n.title}
                        </Typography>
                      </Box>
                    ) : (
                      <Typography variant="body2" fontWeight={n.read ? 400 : 600} noWrap>
                        {n.title}
                      </Typography>
                    )}
                    {n.body && (
                      <Typography variant="caption" color="text.secondary" noWrap display="block">
                        {n.body}
                      </Typography>
                    )}
                    <Typography variant="caption" color="text.disabled">
                      {new Date(n.createdAt).toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" })}
                    </Typography>
                  </Box>
                  <Tooltip title={n.read ? "Mark as unread" : "Mark as read"}>
                    <IconButton
                      size="small"
                      sx={{ alignSelf: "flex-start", position: "relative", zIndex: 1, width: 32, height: 32, flexShrink: 0 }}
                      aria-label={n.read ? "Mark as unread" : "Mark as read"}
                      onClick={(e) => {
                        e.stopPropagation();
                        void setRead(n.id, !n.read);
                      }}
                    >
                      {n.read ? <MarkEmailUnreadOutlinedIcon fontSize="small" /> : <MarkEmailReadOutlinedIcon fontSize="small" />}
                    </IconButton>
                  </Tooltip>
                  <Tooltip title="Delete notification">
                    <IconButton
                      size="small"
                      color="error"
                      sx={{
                        alignSelf: "flex-start",
                        position: "relative",
                        zIndex: 1,
                        width: 32,
                        height: 32,
                        flexShrink: 0,
                        opacity: 0.75,
                        bgcolor: "action.hover",
                        "&:hover": {
                          opacity: 1,
                          bgcolor: "error.light",
                          color: "error.contrastText",
                        },
                      }}
                      aria-label="Delete notification"
                      onClick={(e) => {
                        e.stopPropagation();
                        deleteNotification(n.id, !n.read);
                      }}
                    >
                      <CloseIcon fontSize="small" />
                    </IconButton>
                  </Tooltip>
                </Box>
              </Paper>
            ))
          )}
          {list.nextCursor && (
            <Box sx={{ display: "flex", justifyContent: "center", py: 1 }}>
              <Button size="small" onClick={loadMore} disabled={loadingMore} sx={{ fontSize: 12 }}>
                {loadingMore ? "Loading…" : "Load more"}
              </Button>
            </Box>
          )}
        </Box>
      </Popover>
    </>
  );
}
