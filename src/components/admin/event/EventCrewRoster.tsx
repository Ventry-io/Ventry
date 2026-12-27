"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Alert,
  Avatar,
  Box,
  Button,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  MenuItem,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from "@mui/material";

// Mirrors OrgSettings.tsx's CREW_TABLE_SX so crew tables stack consistently on mobile.
const ROSTER_TABLE_SX = {
  "& thead": { display: { xs: "none", md: "table-header-group" } },
  "& tbody": { display: { xs: "block", md: "table-row-group" } },
  "& tbody tr": { display: { xs: "block", md: "table-row" }, borderBottom: { xs: "1px solid", md: 0 }, borderColor: "divider", py: { xs: 1, md: 0 } },
  "& tbody td": { display: { xs: "block", md: "table-cell" }, borderBottom: { xs: 0, md: "1px solid" }, borderColor: "divider", overflowWrap: "anywhere" },
  "& td[data-label]::before": { content: { xs: "attr(data-label)", md: "none" }, display: "block", color: "text.secondary", fontSize: "0.75rem", mb: 0.5 },
};

type Member = {
  membershipId: string;
  adminId: string;
  accessLevel: "READ" | "WRITE";
  admin: { user: { id: string; name: string; email: string; image: string | null } };
  assignment: { departmentId: string | null; role: string | null; department: { name: string } | null } | null;
  registered: boolean;
};

type Department = { id: string; name: string; eventId: number | null };

export default function EventCrewRoster({
  eventId,
  eventName,
  orgId,
}: {
  eventId: number;
  eventName: string;
  orgId: string;
}) {
  const [data, setData] = useState<{ members: Member[]; departments: Department[]; canWrite: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, { departmentId: string | null; role: string | null }>>({});
  const [newDepartmentName, setNewDepartmentName] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch(`/api/admin/event/${eventId}/crew`);
    if (!res.ok) throw new Error((await res.json().catch(() => null))?.error || "Could not load the crew roster.");
    return res.json();
  }, [eventId]);

  useEffect(() => {
    void load()
      .then((result) => {
        setData(result);
        setDrafts(
          Object.fromEntries(
            result.members.map((m: Member) => [
              m.membershipId,
              { departmentId: m.assignment?.departmentId ?? null, role: m.assignment?.role ?? null },
            ]),
          ),
        );
      })
      .catch((err) => setError(err.message));
  }, [load]);

  async function patch(body: Record<string, unknown>) {
    const res = await fetch(`/api/admin/event/${eventId}/crew`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const result = await res.json();
    if (!res.ok) throw new Error(result.error || "Could not save. Please retry.");
  }

  async function saveAssignment(membershipId: string) {
    setSaving(membershipId);
    setError(null);
    try {
      const draft = drafts[membershipId];
      await patch({ action: "assign", membershipId, ...draft });
      setData(await load());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Connection failed. Please retry.");
    } finally {
      setSaving(null);
    }
  }

  async function unassign(membershipId: string) {
    setSaving(membershipId);
    setError(null);
    try {
      await patch({ action: "unassign", membershipId });
      setDrafts((prev) => ({ ...prev, [membershipId]: { departmentId: null, role: null } }));
      setData(await load());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Connection failed. Please retry.");
    } finally {
      setSaving(null);
    }
  }

  async function addDepartment(name: string) {
    setSaving("__department__");
    setError(null);
    try {
      const res = await fetch(`/api/admin/organizations/${orgId}/crew`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "department", eventId, name, planning: "" }),
      });
      const result = await res.json();
      if (!res.ok) throw new Error(result.error || "Could not add department.");
      setNewDepartmentName(null);
      setData(await load());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Connection failed. Please retry.");
    } finally {
      setSaving(null);
    }
  }

  if (!data)
    return error ? <Alert severity="error">{error}</Alert> : <CircularProgress aria-label="Loading crew roster" />;

  return (
    <Stack spacing={3}>
      <Stack direction={{ xs: "column", sm: "row" }} alignItems={{ xs: "flex-start", sm: "center" }} justifyContent="space-between">
        <Box>
          <Typography variant="h6">Crew — {eventName}</Typography>
          <Typography color="text.secondary">
            Assign org members to a department and role for this event only.
          </Typography>
        </Box>
        {data.canWrite ? (
          <Button onClick={() => setNewDepartmentName("")}>Add event-only department</Button>
        ) : null}
      </Stack>
      {!data.canWrite ? <Alert severity="info">You have read-only access to this event&apos;s crew.</Alert> : null}
      {error ? <Alert severity="error">{error}</Alert> : null}
      {data.members.some((m) => m.assignment && !m.registered) ? (
        <Alert severity="warning">
          Some assigned crew haven&apos;t registered for this event yet — they won&apos;t get a badge until they do.
        </Alert>
      ) : null}
      <Box sx={{ overflowX: "auto" }}>
        <Table size="small" sx={ROSTER_TABLE_SX}>
          <TableHead>
            <TableRow>
              <TableCell>Member</TableCell>
              <TableCell>Department</TableCell>
              <TableCell>Role</TableCell>
              <TableCell>Registered</TableCell>
              {data.canWrite ? <TableCell align="right">Actions</TableCell> : null}
            </TableRow>
          </TableHead>
          <TableBody>
            {data.members.map((m) => {
              const draft = drafts[m.membershipId] ?? { departmentId: null, role: null };
              return (
                <TableRow key={m.membershipId}>
                  <TableCell data-label="Member">
                    <Stack direction="row" alignItems="center" spacing={1.5}>
                      <Avatar src={m.admin.user.image ?? undefined} sx={{ width: 32, height: 32, fontSize: "0.8rem" }}>
                        {(m.admin.user.name || m.admin.user.email).charAt(0).toUpperCase()}
                      </Avatar>
                      <Box>
                        <Typography variant="body2" fontWeight={500}>
                          {m.admin.user.name}
                        </Typography>
                        <Typography variant="caption" color="text.secondary">
                          {m.admin.user.email}
                        </Typography>
                      </Box>
                    </Stack>
                  </TableCell>
                  <TableCell data-label="Department">
                    <TextField
                      select
                      size="small"
                      value={draft.departmentId || ""}
                      disabled={!data.canWrite || saving === m.membershipId}
                      slotProps={{ select: { displayEmpty: true } }}
                      onChange={(e) =>
                        setDrafts((prev) => ({
                          ...prev,
                          [m.membershipId]: { ...draft, departmentId: e.target.value || null },
                        }))
                      }
                      sx={{ minWidth: 160 }}
                    >
                      <MenuItem value="">Unassigned</MenuItem>
                      {data.departments.map((d) => (
                        <MenuItem key={d.id} value={d.id}>
                          {d.name}
                        </MenuItem>
                      ))}
                    </TextField>
                  </TableCell>
                  <TableCell data-label="Role">
                    <TextField
                      size="small"
                      value={draft.role || ""}
                      disabled={!data.canWrite || saving === m.membershipId}
                      onChange={(e) =>
                        setDrafts((prev) => ({ ...prev, [m.membershipId]: { ...draft, role: e.target.value || null } }))
                      }
                      slotProps={{ htmlInput: { maxLength: 80 } }}
                      sx={{ minWidth: 160 }}
                    />
                  </TableCell>
                  <TableCell data-label="Registered">
                    {m.registered ? (
                      <Chip label="Registered" color="success" size="small" variant="outlined" />
                    ) : (
                      <Chip label="Not registered" size="small" variant="outlined" />
                    )}
                  </TableCell>
                  {data.canWrite ? (
                    <TableCell align="right" data-label="Actions">
                      <Stack direction="row" spacing={1} justifyContent="flex-end">
                        <Button size="small" disabled={saving === m.membershipId} onClick={() => void saveAssignment(m.membershipId)}>
                          Save
                        </Button>
                        {m.assignment ? (
                          <Button size="small" color="error" disabled={saving === m.membershipId} onClick={() => void unassign(m.membershipId)}>
                            Unassign
                          </Button>
                        ) : null}
                      </Stack>
                    </TableCell>
                  ) : null}
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </Box>
      <Dialog open={newDepartmentName !== null} onClose={() => setNewDepartmentName(null)} fullWidth maxWidth="sm">
        <Box
          component="form"
          onSubmit={(e) => {
            e.preventDefault();
            if (newDepartmentName) void addDepartment(newDepartmentName);
          }}
        >
          <DialogTitle>Add event-only department</DialogTitle>
          <DialogContent>
            <TextField
              autoFocus
              required
              fullWidth
              margin="normal"
              label="Department name"
              value={newDepartmentName || ""}
              disabled={saving === "__department__"}
              onChange={(e) => setNewDepartmentName(e.target.value)}
              helperText="Only available for this event, alongside the org-wide departments."
              slotProps={{ htmlInput: { maxLength: 80 } }}
            />
          </DialogContent>
          <DialogActions>
            <Button disabled={saving === "__department__"} onClick={() => setNewDepartmentName(null)}>
              Cancel
            </Button>
            <Button type="submit" variant="contained" disabled={saving === "__department__" || !newDepartmentName}>
              {saving === "__department__" ? "Saving…" : "Add department"}
            </Button>
          </DialogActions>
        </Box>
      </Dialog>
    </Stack>
  );
}
