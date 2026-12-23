"use client";

import { Alert, Button, Chip, Container, Paper, Stack, Typography } from "@mui/material";
import { Add, ArrowBack, Edit, GridView, OpenInNew, RateReview } from "@mui/icons-material";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { Fragment, useId, useState, useTransition } from "react";
import { AdminOrgPermission, ApplicationStatus } from "@/generated/prisma/enums";
import type { Command, dashboard } from "@/lib/applications/engine";
import {
  type Answers,
  type Config,
  type Field,
  type Status,
  canWithdraw,
  decisions,
  maxFields,
  choices,
  visible,
  validateAnswers,
  isImageData,
} from "@/lib/applications/form";
import { dealerForm, dealerPresets } from "@/lib/applications/dealers";
import QuestionEditor from "./QuestionEditor";
import styles from "./applications.module.css";

type Data = Awaited<ReturnType<typeof dashboard>>;
type Form = Data["forms"][number];
type Send = (command: Command) => void;
const statuses = Object.values(ApplicationStatus);
const title = (s: string) => {
  const t = s.replaceAll("_", " ").toLowerCase();
  return t.charAt(0).toUpperCase() + t.slice(1);
};
const stamp = (value: string | Date) =>
  `${new Date(value).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" })} UTC`;
const text = (data: FormData, key: string) => String(data.get(key) ?? "").trim();
const date = (data: FormData, key: string) => (text(data, key) ? new Date(text(data, key)).toISOString() : null);

export default function Applications({ data }: { data: Data }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [message, setMessage] = useState("");
  const send: Send = (command) =>
    start(async () => {
      setMessage("");
      try {
        const response = await fetch(`/api/event/${data.eventId}/applications`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(command),
        });
        if (!response.ok) {
          setMessage((await response.json()).error);
          return;
        }
        setMessage("Saved");
        router.refresh();
      } catch {
        setMessage("Could not confirm save. Reload to check your application.");
      }
    });
  return (
    <Container maxWidth="md" className={styles.workspace} sx={data.admin ? { ml: 0, px: { xs: 0, sm: 0 } } : undefined}>
      {data.admin ? (
        <Button
          variant="outlined"
          sx={{ mb: 2 }}
          startIcon={<OpenInNew />}
          href={`/events/${data.eventId}/applications`}
        >
          View applicant page
        </Button>
      ) : (
        <Button variant="outlined" sx={{ mb: 2 }} startIcon={<ArrowBack />} href={`/events/${data.eventId}`}>
          Back to {data.name}
        </Button>
      )}
      <Typography variant="h4" component="h1" gutterBottom>
        {data.admin ? `Application forms · ${data.name}` : "Applications"}
      </Typography>
      {(pending || message) && (
        <Alert
          sx={{ position: "sticky", top: 80, zIndex: 1 }}
          severity={pending ? "info" : message === "Saved" ? "success" : "error"}
        >
          {pending ? "Saving…" : message}
        </Alert>
      )}
      <fieldset disabled={pending} style={{ border: 0, padding: 0 }}>
        {data.manage && (
          <Paper className={styles.card}>
            <Editor key={data.forms.length} send={send} />
          </Paper>
        )}
        {data.admin && !data.manage && (
          <Alert severity="info">
            Event and organization owners can configure forms. Review access depends on your organization permissions.
          </Alert>
        )}
        {!data.forms.length && <p>{data.admin ? "This event has no application forms yet." : "No application forms available."}</p>}
        {data.forms.map((form) => (
          <Paper key={`${form.id}-${form.version}`} className={styles.card}>
            <Typography variant="h5" component="h2">
              {form.title}
            </Typography>
            <p>{form.description}</p>
            <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: "wrap", alignItems: "center" }}>
              <Chip
                size="small"
                color={form.config && !form.config.published ? "default" : form.open ? "success" : "warning"}
                label={form.config && !form.config.published ? "Unpublished" : form.open ? "Open" : "Closed"}
              />
              {form.opens && <Typography variant="body2">Opens {stamp(form.opens)}</Typography>}
              {form.closes && <Typography variant="body2">Closes {stamp(form.closes)}</Typography>}
            </Stack>
            {form.config && <Editor form={form} send={send} />}
            {form.review && (
              <Button variant="outlined" startIcon={<RateReview />} href={`?type=${form.id}#reviews`}>
                Review applications
              </Button>
            )}
            {!data.admin && <Applicant key={form.mine?.revision} form={form} send={send} />}
          </Paper>
        ))}
        {data.active && (
          <Reviews
            key={[data.active, data.page, data.filter, ...data.rows.map((r) => r.revision)].join("-")}
            data={data}
            send={send}
          />
        )}
      </fieldset>
    </Container>
  );
}

function Editor({ form, send }: { form?: Form; send: Send }) {
  const c = form?.config;
  const [permissions, setPermissions] = useState<AdminOrgPermission[]>(c?.permission ?? ["EVENT_APPROVAL"]);
  const [heading, setHeading] = useState(c?.title ?? "");
  const [description, setDescription] = useState(c?.description ?? "");
  const [fields, setFields] = useState<Field[]>(c?.fields ?? []);
  const id = useId();
  const [panel, setPanel] = useState<"form" | "templates" | null>(null);
  const [times, setTimes] = useState<{ opens: string; closes: string }>();
  function local(value?: string | null) {
    if (!value) return "";
    const d = new Date(value);
    return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  }
  return (
    <Stack spacing={2}>
      <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5}>
        <Button
          variant={form ? "outlined" : "contained"}
          size={form ? "medium" : "large"}
          startIcon={form ? <Edit /> : <Add />}
          aria-expanded={panel === "form"}
          aria-controls={id}
          onClick={() => {
            if (!times) setTimes({ opens: local(c?.opens), closes: local(c?.closes) });
            setPanel(panel === "form" ? null : "form");
          }}
        >
          {form ? `Edit form · version ${form.version}` : "Create application form"}
        </Button>
        {!form && (
          <Button
            variant="outlined"
            size="large"
            startIcon={<GridView />}
            sx={{ borderColor: "primary.main" }}
            aria-expanded={panel === "templates"}
            aria-controls={`${id}-templates`}
            onClick={() => setPanel(panel === "templates" ? null : "templates")}
          >
            Start from a template
          </Button>
        )}
      </Stack>
      {!form && (
        <Stack id={`${id}-templates`} spacing={2} sx={{ display: panel === "templates" ? "flex" : "none" }}>
          <Typography variant="h6" component="h2">
            Dealers&apos; Den
          </Typography>
          <Typography variant="body2">
            Starting points modeled on common convention booking rules. None are official. Edit the questions, trading
            days and agreements before you publish.
          </Typography>
          <div className={styles.presets}>
          {dealerPresets.map((preset) => (
            <Paper variant="outlined" key={preset.name} className={styles.card}>
              <Typography variant="h6" component="h3">
                {preset.name}
              </Typography>
              <p>{preset.description}</p>
              <Button
                type="button"
                variant="outlined"
                aria-label={`Use ${preset.name}`}
                onClick={() => {
                  if (
                    (fields.length || heading || description) &&
                    !confirm("Replace the current title, description and questions with this template?")
                  )
                    return;
                  const template = dealerForm(preset);
                  setHeading(template.title);
                  setDescription(template.description);
                  setFields(template.fields);
                  setPanel("form");
                }}
              >
                Use template
              </Button>
            </Paper>
          ))}
          </div>
        </Stack>
      )}
      <form
        id={id}
        style={{ display: panel === "form" ? "grid" : "none" }}
        onSubmit={(e) => {
          e.preventDefault();
          const d = new FormData(e.currentTarget);
          send({
            op: "configure",
            typeId: form?.id,
            version: form?.version ?? 0,
            config: {
              title: text(d, "title"),
              description: text(d, "description"),
              published: d.has("published"),
              opens: date(d, "opens"),
              closes: date(d, "closes"),
              maximum: Number(d.get("maximum")) || null,
              withdraw: d.has("withdraw"),
              permission: permissions,
              permissionMode: text(d, "permissionMode") as Config["permissionMode"],
              action: text(d, "action") as Config["action"],
              notify: d.getAll("notify") as Status[],
              fields,
            },
          });
        }}
      >
        <label>
          Title
          <input name="title" value={heading} onChange={(e) => setHeading(e.target.value)} maxLength={160} required />
        </label>
        <label>
          Description
          <textarea
            name="description"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            maxLength={3000}
          />
        </label>
        <div className={styles.pair}>
        {(["opens", "closes"] as const).map((key) => (
          <label key={key}>
            {key === "opens" ? "Opens" : "Closes"} (local time)
            <input
              type="datetime-local"
              name={key}
              value={times?.[key] ?? ""}
              onChange={(e) => setTimes({ opens: "", closes: "", ...times, [key]: e.target.value })}
            />
          </label>
        ))}
        </div>
        <label>
          Maximum submissions (blank for unlimited)
          <input type="number" min="1" name="maximum" defaultValue={c?.maximum ?? ""} />
        </label>
        <label>
          <input type="checkbox" name="published" defaultChecked={c?.published} />
          Publish on event
        </label>
        <label>
          <input type="checkbox" name="withdraw" defaultChecked={c?.withdraw ?? true} />
          Allow withdrawal before final decision
        </label>
        <fieldset>
          <legend>Required organization permissions for review and approval</legend>
          <div className={styles.notifications}>
            {Object.values(AdminOrgPermission).map((p) => (
              <label key={p}>
                <input
                  type="checkbox"
                  checked={permissions.includes(p)}
                  onChange={(e) => setPermissions(e.target.checked ? [...permissions, p] : permissions.filter((v) => v !== p))}
                />
                {title(p)}
              </label>
            ))}
          </div>
          {!permissions.length && <Alert severity="warning">Select at least one organization permission.</Alert>}
          <label>
            Permission rule
            <select name="permissionMode" defaultValue={c?.permissionMode ?? "ALL"}>
              <option value="ALL">Require all selected permissions</option>
              <option value="ANY">Allow any selected permission</option>
            </select>
          </label>
          <small>Organization members also need write access. Event and organization owners retain access.</small>
        </fieldset>
        <label>
          On approval
          <select name="action" defaultValue={c?.action}>
            <option value="NONE">No action</option>
            <option value="PROGRAM_PROPOSAL">Create program proposal</option>
          </select>
        </label>
        <fieldset className={styles.notifications}>
          <legend>Notify applicant on status change</legend>
          {statuses.map((s) => (
            <label key={s}>
              <input
                type="checkbox"
                name="notify"
                value={s}
                defaultChecked={c ? c.notify.includes(s) : s !== "DRAFT"}
              />
              {title(s)}
            </label>
          ))}
        </fieldset>
        <Typography variant="h6" component="h3">
          Questions ({fields.length})
        </Typography>
        {fields.map((f, i) => (
          <Fragment key={f.id}>
            {f.section && fields[i - 1]?.section !== f.section && (
              <Typography variant="h6" component="h3">
                {f.section}
              </Typography>
            )}
            <QuestionEditor index={i} fields={fields} update={setFields} />
          </Fragment>
        ))}
        <Button
          type="button"
          variant="outlined"
          startIcon={<Add />}
          disabled={fields.length >= maxFields}
          onClick={() => setFields([...fields, { id: crypto.randomUUID(), label: "", type: "text", required: false }])}
        >
          Add question
        </Button>
        <Button type="submit" variant="contained" disabled={!fields.length || !permissions.length}>
          Save form
        </Button>
      </form>
    </Stack>
  );
}

function Summary({ fields, answers }: { fields: Field[]; answers: Answers }) {
  return (
    <dl>
      {fields
        .filter((f) => visible(f, fields, answers))
        .map((f) => (
          <Fragment key={f.id}>
            <dt>{f.label}</dt>
            <dd>
              {f.type === "file" && isImageData(answers[f.id]) ? (
                <Image width={384} height={384} unoptimized src={String(answers[f.id])} alt={f.label} />
              ) : Array.isArray(answers[f.id]) ? (
                (answers[f.id] as string[]).join(", ")
              ) : (
                String(answers[f.id] ?? "No answer")
              )}
            </dd>
          </Fragment>
        ))}
    </dl>
  );
}

function Applicant({ form, send }: { form: Form; send: Send }) {
  const { mine } = form;
  const fields = mine?.status === "NEEDS_CHANGES" ? mine.form : form.fields;
  const editable = mine?.status === "NEEDS_CHANGES" || (form.open && (!mine || mine.status === "DRAFT"));
  const stale = mine?.status === "DRAFT" && mine.version !== form.version;
  const [values, setValues] = useState<Answers>(() => {
    if (!mine) return form.defaults;
    const initial: Answers = {};
    for (const f of fields) {
      const old = mine.form.find((q) => q.id === f.id && q.type === f.type);
      const value = mine.answers[f.id];
      if (!old || value === undefined) continue;
      if (f.type === "boolean" && (f.label !== old.label || f.description !== old.description)) continue;
      if (f.type === "select" && !f.options?.includes(String(value))) continue;
      initial[f.id] = Array.isArray(value) ? value.filter((o) => choices(f, fields, mine.answers).includes(o)) : value;
    }
    return initial;
  });
  const [reading, setReading] = useState(false);
  const [error, setError] = useState("");
  const shown = fields.filter((f) => visible(f, fields, values));
  function change(f: Field, value: Answers[string]) {
    setValues((previous) => {
      const next = { ...previous, [f.id]: value };
      for (const alt of fields.filter((a) => a.alternativesFor === f.id)) {
        const selected = next[alt.id];
        if (Array.isArray(selected)) next[alt.id] = selected.filter((o) => choices(alt, fields, next).includes(o));
      }
      return next;
    });
    setError("");
  }
  const target = { typeId: form.id, revision: mine?.revision ?? 0 };
  return (
    <>
      {mine && (
        <>
          <h3>
            Your application · {mine.title} · {title(mine.status)}
          </h3>
          {mine.history.map((h) => (
            <p key={h.revision}>
              {stamp(h.createdAt)} · {title(h.status)} {h.comment}
            </p>
          ))}
          {stale && (
            <Alert severity="warning">
              Questions changed. Check answers before saving. Removed questions will be dropped.
            </Alert>
          )}
          {(!editable || stale) && <Summary fields={mine.form} answers={mine.answers} />}
        </>
      )}
      {editable && (
        <details open={!!mine}>
          <summary>{mine ? "Edit answers" : "Apply"}</summary>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const submit = (e.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "submit";
              const answers: Answers = {};
              for (const f of shown) {
                const raw = values[f.id];
                const value = typeof raw === "string" ? raw.trim() : raw;
                if (f.type === "boolean") answers[f.id] = !!value;
                else if (value !== undefined && value !== "" && !(Array.isArray(value) && !value.length))
                  answers[f.id] = f.type === "number" ? Number(value) : value;
              }
              const invalid = validateAnswers(fields, answers, submit);
              if (invalid) {
                setError(invalid);
                return;
              }
              send({ ...target, version: form.version, op: submit ? "submit" : "save", answers });
            }}
          >
            {shown.map((f, i) => {
              const value = values[f.id];
              const id = `${form.id}-${f.id}`;
              const props = {
                id,
                name: f.id,
                value: String(value ?? ""),
                required: f.required,
                onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
                  change(f, e.target.value),
              };
              const label = f.label + (f.required ? " *" : "");
              const selected = Array.isArray(value) ? value : [];
              const options = choices(f, fields, values);
              return (
                <Fragment key={f.id}>
                  {f.section && shown[i - 1]?.section !== f.section && (
                    <Typography component="h4" variant="h6">
                      {f.section}
                    </Typography>
                  )}
                  {f.type === "multi" ? (
                    <fieldset>
                      <legend>{label}</legend>
                      {f.description && <span>{f.description}</span>}
                      {(f.min !== undefined || f.max !== undefined) && (
                        <small>
                          Minimum {f.min ?? (f.required ? 1 : 0)} · Maximum {f.max ?? options.length}
                        </small>
                      )}
                      {options.map((o) => (
                        <label key={o}>
                          <input
                            type="checkbox"
                            name={f.id}
                            value={o}
                            checked={selected.includes(o)}
                            disabled={!!f.max && selected.length >= f.max && !selected.includes(o)}
                            onChange={(e) =>
                              change(f, e.target.checked ? [...selected, o] : selected.filter((v) => v !== o))
                            }
                          />
                          {o}
                        </label>
                      ))}
                      {!options.length && <small>No remaining choices</small>}
                    </fieldset>
                  ) : (
                    <div>
                      <label htmlFor={id}>
                        {label}
                        {f.type === "boolean" ? (
                          <input
                            id={id}
                            type="checkbox"
                            name={f.id}
                            checked={value === true}
                            onChange={(e) => change(f, e.target.checked)}
                            required={f.required}
                          />
                        ) : f.type === "textarea" ? (
                          <textarea {...props} rows={4} />
                        ) : f.type === "select" ? (
                          <select {...props}>
                            <option value="">Choose…</option>
                            {f.options?.map((o) => (
                              <option key={o}>{o}</option>
                            ))}
                          </select>
                        ) : f.type === "file" ? (
                          <>
                            JPEG or PNG, up to 512 KiB
                            <input
                              id={id}
                              type="file"
                              accept="image/jpeg,image/png"
                              disabled={reading}
                              onChange={(e) => {
                                const file = e.target.files?.[0];
                                e.target.value = "";
                                if (!file) return;
                                if (!["image/jpeg", "image/png"].includes(file.type)) {
                                  alert("Choose a JPEG or PNG image");
                                  return;
                                }
                                if (file.size > 524288) {
                                  alert("Image exceeds 512 KiB");
                                  return;
                                }
                                const reader = new FileReader();
                                setReading(true);
                                reader.onload = () => change(f, String(reader.result));
                                reader.onerror = () => alert("Unable to read image");
                                reader.onloadend = () => setReading(false);
                                reader.readAsDataURL(file);
                              }}
                            />
                          </>
                        ) : (
                          <input
                            {...props}
                            type={f.type}
                            min={f.min}
                            max={f.max}
                            step={f.type === "number" ? (f.integer ? 1 : "any") : undefined}
                          />
                        )}
                      </label>
                      {f.description && <small>{f.description}</small>}
                      {f.type === "file" && isImageData(value) && (
                        <>
                          <Image width={384} height={384} unoptimized src={String(value)} alt={f.label} />
                          <Button variant="outlined" type="button" onClick={() => change(f, "")}>
                            Remove image
                          </Button>
                        </>
                      )}
                    </div>
                  )}
                </Fragment>
              );
            })}
            {error && <Alert severity="error">{error}</Alert>}
            <Button variant="outlined" disabled={reading} type="submit" value="save" formNoValidate>
              Save draft
            </Button>
            <Button disabled={reading} type="submit" value="submit" variant="contained">
              Submit application
            </Button>
          </form>
        </details>
      )}
      {mine && form.withdraw && canWithdraw(mine.status) && (
        <Button
          variant="outlined"
          color="error"
          onClick={() => {
            if (confirm("Withdraw permanently? You cannot reapply.")) send({ ...target, op: "withdraw" });
          }}
        >
          Withdraw
        </Button>
      )}
    </>
  );
}

function Reviews({ data, send }: { data: Data; send: Send }) {
  const typeId = data.active ?? "";
  const [checked, setChecked] = useState<string[]>([]);
  const link = (page: number, status = data.filter ?? "") => `?type=${typeId}&status=${status}&page=${page}#reviews`;
  return (
    // biome-ignore lint/correctness/useUniqueElementIds: one review anchor per event page
    <Stack spacing={2} id="reviews" sx={{ scrollMarginTop: 100 }}>
      <Typography variant="h5" component="h2">
        Review · {data.forms.find((f) => f.id === typeId)?.title}
      </Typography>
      <label>
        Status
        <select value={data.filter ?? ""} onChange={(e) => location.assign(link(0, e.target.value))}>
          <option value="">All submissions</option>
          {statuses
            .filter((s) => s !== "DRAFT")
            .map((s) => (
              <option key={s} value={s}>
                {title(s)}
              </option>
            ))}
        </select>
      </label>
      {!data.rows.length && <p>No submissions to review.</p>}
      <Button
        variant="outlined"
        disabled={!checked.length}
        onClick={() =>
          send({
            op: "claim",
            typeId,
            items: data.rows.filter((r) => checked.includes(r.id)).map(({ id, revision }) => ({ id, revision })),
          })
        }
      >
        Assign selected to me ({checked.length})
      </Button>
      {data.rows.map((r) => {
        const assigned = r.reviewerId === data.userId;
        const active = decisions[r.status].length > 0;
        const target = { op: "review", id: r.id, typeId, revision: r.revision } as const;
        return (
          <Paper key={r.id} className={styles.card}>
            <h3>
              {r.user.name} · {r.user.email}
            </h3>
            <p>
              {title(r.status)} · form v{r.version} ·{" "}
              {assigned ? "Assigned to you" : r.reviewerId ? `Reviewer ${r.reviewerId}` : "Unassigned"}
            </p>
            {r.proposal && <p>Program proposal created</p>}
            {active && !r.reviewerId && (
              <label>
                <input
                  type="checkbox"
                  checked={checked.includes(r.id)}
                  onChange={(e) =>
                    setChecked(e.target.checked ? [...checked, r.id] : checked.filter((id) => id !== r.id))
                  }
                />
                Select for assignment
              </label>
            )}
            <Summary fields={r.form} answers={r.answers} />
            <details>
              <summary>Review history</summary>
              {r.history.map((h) => (
                <p key={h.revision}>
                  {stamp(h.createdAt)} · {title(h.status)} · {h.actorId}
                  {h.note && `\nPrivate note: ${h.note}`}
                  {h.score !== null && `\nScore ${h.score}/10`}
                  {h.comment && `\nApplicant comment: ${h.comment}`}
                </p>
              ))}
            </details>
            {active && (assigned || data.manage || !r.reviewerId) && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const d = new FormData(e.currentTarget);
                  const status = text(d, "status") as Status;
                  if (status && !confirm(`Change status to ${title(status).toLowerCase()}?`)) return;
                  send({
                    ...target,
                    status: status || undefined,
                    comment: text(d, "comment") || undefined,
                    note: text(d, "note") || undefined,
                    score: text(d, "score") ? Number(d.get("score")) : undefined,
                  });
                }}
              >
                <label>
                  Private note
                  <textarea name="note" />
                </label>
                <label>
                  Private score (0 to 10)
                  <input name="score" type="number" min="0" max="10" />
                </label>
                <label>
                  Comment sent to applicant
                  <textarea name="comment" />
                </label>
                <label>
                  Decision
                  <select name="status">
                    <option value="">Keep status</option>
                    {decisions[r.status].map((s) => (
                      <option key={s} value={s}>
                        {title(s)}
                      </option>
                    ))}
                  </select>
                </label>
                <Button type="submit" variant="contained">
                  Save review
                </Button>
                {r.reviewerId && (
                  <Button variant="outlined" type="button" onClick={() => send({ ...target, release: true })}>
                    Release assignment
                  </Button>
                )}
              </form>
            )}
          </Paper>
        );
      })}
      {data.page > 0 && (
        <Button variant="outlined" href={link(data.page - 1)}>
          Previous
        </Button>
      )}
      {data.more && (
        <Button variant="outlined" href={link(data.page + 1)}>
          Next
        </Button>
      )}
    </Stack>
  );
}
