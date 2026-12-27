"use client";

import { ArrowDownward, ArrowUpward, DeleteOutline } from "@mui/icons-material";
import { Button, Stack } from "@mui/material";
import { useState } from "react";
import { fieldTypes, type Field } from "@/lib/applications/form";

const formats = {
  boolean: "Checkbox",
  textarea: "Long text",
  file: "Image attachment",
  multi: "Multiple choice",
  select: "Single choice",
  text: "Text",
  number: "Number",
  url: "URL",
  email: "Email",
};

export default function QuestionEditor({
  fields,
  index,
  update,
}: {
  fields: Field[];
  index: number;
  update: (fields: Field[]) => void;
}) {
  const f = fields[index];
  const [open, setOpen] = useState(!f.label);
  function patch(changes: Partial<Field>) {
    update(fields.with(index, { ...f, ...changes }));
  }
  function move(to: number) {
    update(fields.with(index, fields[to]).with(to, f));
  }
  const parent = fields.find((p) => p.id === f.when?.field);
  const choices = f.type === "select" || f.type === "multi";
  return (
    <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>
        {index + 1}. {f.label || "New question"}
        {f.required ? " *" : ""} · {formats[f.type]}
      </summary>
      {open && (
        <fieldset>
          <legend>Question {index + 1}</legend>
          <label>
            Section
            <input
              value={f.section ?? ""}
              maxLength={160}
              onChange={(e) => patch({ section: e.target.value || undefined })}
            />
          </label>
          <label>
            Label
            <input value={f.label} maxLength={160} onChange={(e) => patch({ label: e.target.value })} required />
          </label>
          <label>
            Question description
            <textarea
              value={f.description ?? ""}
              maxLength={2000}
              onChange={(e) => patch({ description: e.target.value || undefined })}
            />
          </label>
          <label>
            Answer format
            <select
              value={f.type}
              onChange={(e) => {
                const type = e.target.value as Field["type"];
                patch({
                  type,
                  profile: undefined,
                  min: undefined,
                  max: undefined,
                  integer: undefined,
                  alternativesFor: undefined,
                  options: type === "select" || type === "multi" ? f.options : undefined,
                });
              }}
            >
              {fieldTypes.map((t) => (
                <option key={t} value={t}>
                  {formats[t]}
                </option>
              ))}
            </select>
          </label>
          {(f.type === "text" || f.type === "email") && (
            <label>
              Profile default
              <select
                value={f.profile ?? ""}
                onChange={(e) => patch({ profile: (e.target.value || undefined) as Field["profile"] })}
              >
                <option value="">None</option>
                {(f.type === "email" ? ["email"] : ["name", "country"]).map((key) => (
                  <option key={key} value={key}>
                    {key}
                  </option>
                ))}
              </select>
            </label>
          )}
          {f.type === "multi" && (
            <label>
              Use remaining choices from
              <select
                value={f.alternativesFor ?? ""}
                onChange={(e) => patch({ alternativesFor: e.target.value || undefined, options: undefined })}
              >
                <option value="">Own choice list</option>
                {fields
                  .filter((p) => p !== f && p.type === "multi" && !p.alternativesFor)
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
              </select>
            </label>
          )}
          {choices && !f.alternativesFor && (
            <label>
              Choices, one per line
              <textarea
                rows={4}
                value={f.options?.join("\n") ?? ""}
                onChange={(e) => patch({ options: e.target.value.split("\n") })}
                required
              />
            </label>
          )}
          {(f.type === "number" || f.type === "multi") && (
            <Stack direction={{ xs: "column", sm: "row" }} spacing={2} sx={{ "& > label": { flex: 1 } }}>
              {(["min", "max"] as const).map((key) => (
                <label key={key}>
                  {key === "min" ? "Minimum" : "Maximum"} {f.type === "multi" ? "selections" : "value"}
                  <input
                    type="number"
                    step={f.type === "multi" || f.integer ? 1 : "any"}
                    min={f.type === "multi" ? (key === "min" ? 0 : 1) : undefined}
                    value={f[key] ?? ""}
                    onChange={(e) => patch({ [key]: e.target.value ? e.target.valueAsNumber : undefined })}
                  />
                </label>
              ))}
            </Stack>
          )}
          {f.type === "number" && (
            <label>
              <input type="checkbox" checked={!!f.integer} onChange={(e) => patch({ integer: e.target.checked })} />
              Whole numbers only
            </label>
          )}
          <label>
            Show question when
            <select
              value={f.when?.field ?? ""}
              onChange={(e) => {
                const p = fields.find((v) => v.id === e.target.value);
                patch({
                  when: p ? { field: p.id, value: p.type === "boolean" ? true : (p.options?.[0] ?? "") } : undefined,
                });
              }}
            >
              <option value="">Always</option>
              {fields
                .filter(
                  (p) =>
                    p !== f &&
                    (p.type === "boolean" || ((p.type === "select" || p.type === "multi") && p.options?.length)),
                )
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                    {p.type === "boolean" ? " is checked" : ""}
                  </option>
                ))}
              {f.when && !parent && <option value={f.when.field}>Removed question, choose another</option>}
            </select>
          </label>
          {parent?.options && (
            <label>
              Selected choice
              <select
                value={String(f.when?.value)}
                onChange={(e) => patch({ when: { field: parent.id, value: e.target.value } })}
              >
                {parent.options.map((o) => (
                  <option key={o} value={o}>
                    {o}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label>
            <input type="checkbox" checked={f.required} onChange={(e) => patch({ required: e.target.checked })} />
            Required
          </label>
          <Stack direction={{ xs: "column", sm: "row" }} flexWrap="wrap" gap={1}>
            <Button
              variant="outlined"
              startIcon={<ArrowUpward />}
              type="button"
              disabled={!index}
              onClick={() => move(index - 1)}
            >
              Move up
            </Button>
            <Button
              variant="outlined"
              startIcon={<ArrowDownward />}
              type="button"
              disabled={index === fields.length - 1}
              onClick={() => move(index + 1)}
            >
              Move down
            </Button>
            <Button
              variant="outlined"
              startIcon={<DeleteOutline />}
              type="button"
              color="error"
              onClick={() => update(fields.filter((v) => v !== f))}
            >
              Remove question
            </Button>
          </Stack>
        </fieldset>
      )}
    </details>
  );
}
