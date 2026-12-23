import sharp from "sharp";
import { z } from "zod";
import { Prisma } from "@/generated/prisma";
import { ApplicationStatus } from "@/generated/prisma/enums";
import { prisma } from "@/lib/prisma/prisma";
import { publishNotificationEvent } from "@/lib/notifications-live";
import {
  type Answers,
  type Config,
  canWithdraw,
  configSchema,
  decisions,
  fieldId,
  isOpen,
  isPlainText,
  validateAnswers,
} from "./form";

const snapshotSchema = z.object({
  title: configSchema.shape.title,
  description: configSchema.shape.description,
  fields: configSchema.shape.fields,
});
const id = z.string().regex(/^[a-zA-Z0-9-]{1,64}$/);
const cleanText = (value: string) => value.trim().replace(/\r\n?/g, "\n").normalize("NFC");
const reviewText = z
  .string()
  .max(3000)
  .transform(cleanText)
  .refine((value) => value.length > 0 && isPlainText(value, true), "Enter a plain-text comment or note");
// Apply new input rules on writes only. Existing snapshots retain their original labels and options.
const newConfig = configSchema.refine(
  (config) =>
    isPlainText(config.title) &&
    isPlainText(config.description, true) &&
    config.fields.every(
      (f) =>
        isPlainText(f.label) &&
        isPlainText(f.section ?? "") &&
        isPlainText(f.description ?? "", true) &&
        (!f.options || f.options.every((choice) => isPlainText(choice))),
    ),
  "Use plain text for titles, descriptions, labels and choices",
);

const revision = z.int().nonnegative().max(2147483646);
const target = { typeId: id, revision };
const item = z.strictObject({ id, revision });
export const command = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("configure"), typeId: id.optional(), version: revision, config: newConfig }),
  z.strictObject({
    op: z.enum(["save", "submit"]),
    ...target,
    version: revision,
    answers: z.record(
      fieldId,
      z.union([z.string().max(700000), z.number(), z.boolean(), z.array(z.string().max(160)).max(50)]),
    ),
  }),
  z.strictObject({ op: z.literal("withdraw"), ...target }),
  z.strictObject({ op: z.literal("claim"), typeId: id, items: z.array(item).min(1).max(25) }),
  z.strictObject({
    op: z.literal("review"),
    ...target,
    id,
    status: z.enum(ApplicationStatus).optional(),
    note: reviewText.optional(),
    score: z.int().min(0).max(10).optional(),
    comment: reviewText.optional(),
    release: z.boolean().optional(),
  }),
]);
export type Command = z.infer<typeof command>;
export class ApplicationError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

async function scope(db: Prisma.TransactionClient, eventId: number, userId: string) {
  const event = await db.event.findUnique({
    where: { id: eventId },
    select: {
      name: true,
      status: true,
      publishAt: true,
      organizationId: true,
      owner: { select: { userId: true } },
      organization: {
        select: {
          owner: { select: { userId: true } },
          members: {
            where: { admin: { userId } },
            select: { accessLevel: true, permissions: true },
          },
        },
      },
    },
  });
  if (!event) throw new ApplicationError("Event not found", 404);
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { isAdmin: true, name: true, email: true, country: true },
  });
  if (!user) throw new ApplicationError("Please sign in", 401);
  const member = event.organization?.members[0];
  const manage = user.isAdmin && (event.owner?.userId === userId || event.organization?.owner.userId === userId);
  const review = (c: Config) => {
    if (manage) return true;
    if (!user.isAdmin || member?.accessLevel !== "WRITE") return false;
    const has = (permission: Config["permission"][number]) => member.permissions.includes(permission);
    return c.permissionMode === "ANY" ? c.permission.some(has) : c.permission.every(has);
  };
  const visible =
    event.status === "PUBLISHED" || (event.status === "DRAFT" && !!event.publishAt && event.publishAt <= new Date());
  return {
    name: event.name,
    where: { eventId, organizationId: event.organizationId },
    manage,
    review,
    visible,
    profile: user,
  };
}

const publicHistory = {
  select: { revision: true, status: true, comment: true, createdAt: true },
  orderBy: { revision: "asc" },
} as const;
export async function dashboard(
  eventId: number,
  userId: string,
  view: "admin" | "applicant",
  selected?: string,
  filter?: string,
  page = 0,
) {
  // Evaluate permissions and fetch submissions from one consistent database snapshot.
  return prisma.$transaction((db) => readDashboard(db, eventId, userId, view, selected, filter, page), {
    isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
  });
}

async function readDashboard(
  db: Prisma.TransactionClient,
  eventId: number,
  userId: string,
  view: "admin" | "applicant",
  selected: string | undefined,
  filter: string | undefined,
  page: number,
) {
  const access = await scope(db, eventId, userId);
  const admin = view === "admin";
  const types = await db.applicationType.findMany({
    where: access.where,
    orderBy: { id: "asc" },
    select: {
      id: true,
      version: true,
      config: true,
      submissions: {
        where: { userId },
        take: admin ? 0 : 1,
        select: {
          revision: true,
          status: true,
          answers: true,
          draft: true,
          version: true,
          form: true,
          history: publicHistory,
        },
      },
    },
  });
  const forms = types.flatMap((t) => {
    // One stored form that fails the current schema must not take down the whole page.
    const c = configSchema.safeParse(t.config).data;
    if (!c) {
      console.error("Skipping invalid application form", { typeId: t.id });
      return [];
    }
    const mine = admin ? undefined : t.submissions[0];
    const review = admin && access.review(c);
    if (admin ? !review : !mine && !(access.visible && c.published)) return [];
    const saved = mine && snapshotSchema.safeParse(mine.form).data;
    if (mine && !saved) console.error("Invalid application snapshot", { typeId: t.id });
    const display = !review && (!c.published || !access.visible) && saved ? saved : c;
    return [
      {
        id: t.id,
        version: t.version,
        review,
        config: admin && access.manage ? c : null,
        title: display.title,
        description: display.description,
        fields: display.fields,
        defaults:
          admin || mine
            ? {}
            : (Object.fromEntries(
                display.fields.flatMap((f) => {
                  const value = f.profile && !f.when && access.profile[f.profile];
                  return value ? [[f.id, value]] : [];
                }),
              ) as Answers),
        opens: display === c ? c.opens : null,
        closes: display === c ? c.closes : null,
        open: access.visible && isOpen(c),
        withdraw: c.withdraw,
        mine:
          mine && saved
            ? {
                revision: mine.revision,
                status: mine.status,
                version: mine.version,
                history: mine.history.filter((h, i) => h.comment || h.status !== mine.history[i - 1]?.status),
                form: saved.fields,
                title: saved.title,
                answers: (mine.draft ?? mine.answers) as Answers,
              }
            : null,
      },
    ];
  });
  if (!admin && !access.visible && !forms.length) throw new ApplicationError("Event not found", 404);
  const active = forms.find((t) => t.id === selected && t.review);
  const status = z.enum(ApplicationStatus).safeParse(filter).data;
  const rows = active
    ? await db.applicationSubmission.findMany({
        where: {
          typeId: active.id,
          type: access.where,
          userId: { not: userId },
          status: { not: "DRAFT", equals: status },
          history: { some: { status: "SUBMITTED" } },
        },
        orderBy: { id: "asc" },
        skip: page * 10,
        take: 11,
        select: {
          id: true,
          revision: true,
          status: true,
          reviewerId: true,
          version: true,
          form: true,
          answers: true,
          user: { select: { name: true, email: true } },
          history: {
            select: { ...publicHistory.select, actorId: true, note: true, score: true },
            orderBy: publicHistory.orderBy,
          },
          proposal: { select: { createdAt: true } },
        },
      })
    : [];
  return {
    eventId,
    name: access.name,
    admin,
    manage: admin && access.manage,
    forms,
    userId,
    active: active?.id,
    page,
    filter: status,
    more: rows.length > 10,
    rows: rows
      .slice(0, 10)
      .flatMap((row) => {
        const form = snapshotSchema.safeParse(row.form).data;
        if (!form) console.error("Skipping invalid application snapshot", { submissionId: row.id });
        return form ? [{ ...row, answers: row.answers as Answers, form: form.fields }] : [];
      }),
  };
}

async function cleanImage(data: string) {
  const encoded = data.slice(data.indexOf(",") + 1);
  const bytes = Buffer.from(encoded, "base64");
  const png = data.startsWith("data:image/png;");
  const signature = png ? "89504e470d0a1a0a" : "ffd8ff";
  if (
    encoded !== bytes.toString("base64") ||
    !bytes.subarray(0, signature.length / 2).equals(Buffer.from(signature, "hex"))
  )
    throw new ApplicationError("Invalid JPEG or PNG");
  if (bytes.length > 524288) throw new ApplicationError("Image exceeds 512 KiB");
  try {
    const image = sharp(bytes, { limitInputPixels: 16000000, failOn: "warning" });
    const metadata = await image.metadata();
    if (metadata.format !== (png ? "png" : "jpeg") || (metadata.pages ?? 1) !== 1) throw Error();
    const clean = await image
      .rotate()
      .flatten({ background: "#ffffff" })
      .resize(1600, 1600, { fit: "inside", withoutEnlargement: true })
      .jpeg()
      .toBuffer();
    if (clean.length <= 524288) return `data:image/jpeg;base64,${clean.toString("base64")}`;
  } catch {
    throw new ApplicationError("Invalid image. Use JPEG or PNG up to 16 megapixels.");
  }
  throw new ApplicationError("Use a smaller image");
}

export const maxTypes = 50;

export async function execute(eventId: number, userId: string, input: Command) {
  // Re-encode images before taking the event lock. The locked pass repeats every check and
  // only accepts images prepared here, so a concurrent change ends in a 409.
  const images = new Map<string, string>();
  if (input.op === "save" || input.op === "submit") {
    const pending = (await apply(prisma, eventId, userId, input, null)) as string[];
    for (const raw of pending) images.set(raw, await cleanImage(raw));
  }
  const notify = await prisma.$transaction((db) => apply(db, eventId, userId, input, images));
  if (typeof notify === "string") await publishNotificationEvent(notify);
}

// With images = null this is a read-only dry run that returns the images to re-encode.
async function apply(
  db: Prisma.TransactionClient,
  eventId: number,
  userId: string,
  input: Command,
  images: Map<string, string> | null,
): Promise<string[] | string | undefined> {
  const access = await scope(db, eventId, userId);
  const forbidden = () => new ApplicationError("Access denied", 403);
  const conflict = () => new ApplicationError("Application changed. Reload and try again.", 409);
  if (input.op === "configure" && !access.manage) throw forbidden();
  // Serialize capacity checks, form edits and competing decisions for this event. An advisory
  // lock takes no row lock, so registrations and event edits never wait on application writes.
  if (images) await db.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtext('applications'), ${eventId}::int)`;
  if (input.op === "configure") {
    if (!input.typeId) {
      if ((await db.applicationType.count({ where: access.where })) >= maxTypes)
        throw new ApplicationError(`At most ${maxTypes} application forms per event`, 409);
      await db.applicationType.create({ data: { ...access.where, config: input.config } });
    } else {
      const result = await db.applicationType.updateMany({
        where: { ...access.where, id: input.typeId, version: input.version },
        data: { config: input.config, version: { increment: 1 } },
      });
      if (!result.count) throw conflict();
    }
    return;
  }
  const type = await db.applicationType.findFirst({ where: { ...access.where, id: input.typeId } });
  if (!type) throw new ApplicationError("Form not found", 404);
  const c = configSchema.parse(type.config);
  const where = { typeId: type.id, type: access.where };
  if (input.op === "claim" || input.op === "review") {
    if (!access.review(c)) throw forbidden();
    if (input.op === "claim") {
      for (const target of input.items) {
        const result = await db.applicationSubmission.updateMany({
          where: {
            ...where,
            ...target,
            userId: { not: userId },
            reviewerId: null,
            status: { in: ["SUBMITTED", "UNDER_REVIEW", "WAITLISTED"] },
          },
          data: { reviewerId: userId, revision: { increment: 1 } },
        });
        if (!result.count) throw conflict();
        const row = await db.applicationSubmission.findFirstOrThrow({ where: { ...where, id: target.id } });
        await db.applicationReview.create({
          data: {
            submissionId: row.id,
            revision: row.revision,
            actorId: userId,
            status: row.status,
            note: "Claimed for review",
          },
        });
      }
      return;
    }
  }
  const reviewing = input.op === "review";
  const current = await db.applicationSubmission.findFirst({
    where: {
      ...where,
      ...(reviewing ? { id: input.id, userId: { not: userId }, status: { not: "DRAFT" as const } } : { userId }),
    },
  });
  if ((current?.revision ?? 0) !== input.revision) throw conflict();
  const revision = input.revision + 1;
  let status = current?.status ?? ApplicationStatus.DRAFT;
  let reviewerId = current?.reviewerId;
  let answers: Answers | undefined;
  let comment: string | undefined, note: string | undefined, score: number | undefined;
  if (reviewing) {
    if (!current || !["SUBMITTED", "UNDER_REVIEW", "WAITLISTED"].includes(status)) throw conflict();
    // Another reviewer's claim blocks only while that reviewer still has review access.
    if (
      reviewerId &&
      reviewerId !== userId &&
      !access.manage &&
      (await scope(db, eventId, reviewerId).then(
        (holder) => holder.review(c),
        () => false,
      ))
    )
      throw forbidden();
    if (input.release) {
      if (!reviewerId || input.status || input.comment || input.note || input.score !== undefined) throw conflict();
      reviewerId = null;
      note = "Released assignment";
    } else {
      if (!input.status && !input.comment && !input.note && input.score === undefined)
        throw new ApplicationError("Review is empty");
      if (input.status && !decisions[status].includes(input.status)) throw conflict();
      if (input.status === "NEEDS_CHANGES" && !input.comment) throw new ApplicationError("Explain requested changes");
      status = input.status ?? status;
      reviewerId = userId;
      ({ note, comment, score } = input);
    }
  } else if (input.op === "withdraw") {
    if (!c.withdraw) throw new ApplicationError("Withdrawal is not allowed for this form", 403);
    if (!current || !canWithdraw(status)) throw conflict();
    status = "WITHDRAWN";
  } else {
    if (!["DRAFT", "NEEDS_CHANGES"].includes(status) || input.version !== type.version) throw conflict();
    const correcting = status === "NEEDS_CHANGES";
    // Requested corrections stay possible after the form closes.
    if (!correcting && (!access.visible || !isOpen(c))) throw new ApplicationError("Applications closed", 403);
    const fields = correcting ? snapshotSchema.parse(current?.form).fields : c.fields;
    answers = { ...input.answers };
    for (const f of fields) {
      const value = answers[f.id];
      if (typeof value !== "string") continue;
      if (f.type === "text" || f.type === "textarea") answers[f.id] = cleanText(value);
      if (f.type === "email" || f.type === "url") answers[f.id] = value.trim();
    }
    const invalid = validateAnswers(fields, answers, input.op === "submit");
    if (invalid) throw new ApplicationError(invalid);
    const pending: string[] = [];
    for (const image of fields.filter((f) => f.type === "file" && input.answers[f.id])) {
      const unchanged =
        current &&
        snapshotSchema.parse(current.form).fields.some((f) => f.id === image.id && f.type === "file") &&
        answers[image.id] === ((current.draft ?? current.answers) as Answers)[image.id];
      if (unchanged) continue;
      const raw = String(answers[image.id]);
      if (!images) pending.push(raw);
      else {
        const clean = images.get(raw);
        if (!clean) throw conflict();
        answers[image.id] = clean;
      }
    }
    if (!images) return pending;
    if (input.op === "submit") {
      if (
        !correcting &&
        c.maximum &&
        (await db.applicationSubmission.count({ where: { ...where, status: { notIn: ["DRAFT", "WITHDRAWN"] } } })) >=
          c.maximum
      )
        throw new ApplicationError("Submission limit reached", 409);
      status = "SUBMITTED";
    }
  }
  const snapshot = { version: type.version, form: snapshotSchema.parse(c) };
  const row = current
    ? await db.applicationSubmission.update({
        where: { id: current.id, ...where, revision: input.revision },
        data: {
          status,
          revision,
          reviewerId,
          ...(status === "NEEDS_CHANGES" && answers ? { draft: answers } : { answers, draft: Prisma.DbNull }),
          ...(current.status === "DRAFT" && answers ? snapshot : {}),
        },
      })
    : await db.applicationSubmission.create({
        data: { typeId: type.id, userId, status, ...snapshot, answers: answers ?? {} },
      });
  await db.applicationReview.create({
    data: {
      submissionId: row.id,
      actorId: userId,
      revision,
      status,
      comment,
      note,
      score,
      answers: answers && status === "SUBMITTED" ? answers : undefined,
    },
  });
  if (status === "APPROVED" && c.action === "PROGRAM_PROPOSAL") {
    await db.programProposal.create({ data: { submissionId: row.id } });
  }
  if ((status !== current?.status && c.notify.includes(status)) || comment) {
    await db.notification.create({
      data: {
        userId: row.userId,
        type: "EVENT",
        title: `${access.name} · ${c.title}`,
        body: [status, comment].filter(Boolean).join("\n"),
        link: `/events/${eventId}/applications`,
      },
    });
    return row.userId;
  }
}
