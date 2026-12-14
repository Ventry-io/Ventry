"use client";

import { useEffect, useId, useState } from "react";
import { useRouter, useSearchParams, usePathname } from "next/navigation";
import {
  Box,
  Checkbox,
  Chip,
  FormControl,
  InputLabel,
  ListItemText,
  MenuItem,
  Select,
  type SelectChangeEvent,
} from "@mui/material";

type Org = { id: string; name: string };

function AdminOrgFilterSelectInner() {
  const labelId = useId();
  const [orgs, setOrgs] = useState<Org[] | null>(null);
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const raw = searchParams.get("orgFilter");

  useEffect(() => {
    fetch("/api/admin/organizations")
      .then((r) => r.json())
      .then((data) => setOrgs(data.organizations ?? []))
      .catch(() => setOrgs([]));
  }, []);

  if (!orgs || orgs.length === 0) return null;

  const options = [{ id: "personal", name: "Personal" }, ...orgs];
  const knownIds = new Set(options.map((o) => o.id));
  const selected = (raw ? raw.split(",") : []).filter((id) => knownIds.has(id));
  const labelFor = (id: string) => options.find((o) => o.id === id)?.name ?? id;

  const handleChange = (event: SelectChangeEvent<string[]>) => {
    const next =
      typeof event.target.value === "string" ? event.target.value.split(",") : event.target.value;
    const params = new URLSearchParams(searchParams.toString());
    if (next.length === 0) {
      params.delete("orgFilter");
    } else {
      params.set("orgFilter", next.join(","));
    }
    const qs = params.toString();
    router.replace(`${pathname}${qs ? `?${qs}` : ""}`);
  };

  return (
    <Box sx={{ mb: 2 }}>
      <FormControl size="small" sx={{ minWidth: 220 }}>
        <InputLabel id={labelId}>Organization</InputLabel>
        <Select
          labelId={labelId}
          label="Organization"
          multiple
          displayEmpty
          value={selected}
          onChange={handleChange}
          renderValue={(sel) =>
            sel.length === 0 ? (
              "No filter"
            ) : (
              <Box sx={{ display: "flex", flexWrap: "wrap", gap: 0.5 }}>
                {sel.map((id) => (
                  <Chip key={id} label={labelFor(id)} size="small" />
                ))}
              </Box>
            )
          }
        >
          {options.map((org) => (
            <MenuItem key={org.id} value={org.id}>
              <Checkbox checked={selected.includes(org.id)} size="small" />
              <ListItemText primary={org.name} />
            </MenuItem>
          ))}
        </Select>
      </FormControl>
    </Box>
  );
}

import { Suspense } from "react";

export default function AdminOrgFilterSelect() {
  return (
    <Suspense fallback={null}>
      <AdminOrgFilterSelectInner />
    </Suspense>
  );
}
