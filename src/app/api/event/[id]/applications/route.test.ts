// @vitest-environment node
import { dealerForm, dealerPresets } from "@/lib/applications/dealers";
import { expect, test, vi } from "vitest";
import { configSchema, decisions, isOpen, validateAnswers, type Config } from "@/lib/applications/form";

vi.mock("@/lib/auth/session", () => ({ getSession: vi.fn() }));
vi.mock("@/lib/notifications-live", () => ({ publishNotificationEvent: vi.fn() }));
const config: Config = {
  title: "Panel",
  description: "",
  opens: null,
  closes: null,
  maximum: 1,
  published: true,
  withdraw: true,
  fields: [{ id: "name", label: "Panel name", type: "text", required: true }],
  notify: ["APPROVED"],
  permission: ["EVENT_APPROVAL"],
  permissionMode: "ALL",
  action: "PROGRAM_PROPOSAL",
};

test("legacy permissions remain valid and empty, duplicate or unknown permissions fail", () => {
  const { permissionMode: _mode, ...legacy } = config;
  expect(configSchema.parse({ ...legacy, permission: "EVENT_APPROVAL" })).toEqual(config);
  for (const permission of [[], ["COMMUNITY", "COMMUNITY"], ["UNKNOWN"]]) {
    expect(configSchema.safeParse({ ...config, permission }).success).toBe(false);
  }
});

test("validates field definitions, partial drafts and submission windows", () => {
  expect(configSchema.safeParse({ ...config, fields: [...config.fields, ...config.fields] }).success).toBe(false);
  expect(isOpen({ ...config, opens: new Date(100).toISOString() }, 99)).toBe(false);
  expect(isOpen({ ...config, closes: new Date(100).toISOString() }, 100)).toBe(false);
  expect(validateAnswers(config.fields, {}, false)).toBeUndefined();
  expect(validateAnswers(config.fields, {}, true)).toBeTruthy();
  expect(validateAnswers(config.fields, { extra: true }, false)).toBeTruthy();
  for (const [type, value] of [
    ["select", "other"],
    ["number", "1"],
    ["boolean", false],
    ["url", "javascript:test"],
    ["file", "fake"],
  ] as const) {
    expect(validateAnswers([{ ...config.fields[0], type, options: ["yes"] }], { name: value }, true)).toBeTruthy();
  }
  expect(decisions.SUBMITTED).not.toContain("APPROVED");
  expect(decisions.APPROVED).toEqual([]);
});

// Set APPLICATION_TEST_DATABASE_URL to an isolated, migrated PostgreSQL database.
test.runIf(process.env.APPLICATION_TEST_DATABASE_URL)(
  "API scopes reviewers, snapshots forms and serializes capacity and approval",
  async () => {
    vi.stubEnv("DATABASE_URL", process.env.APPLICATION_TEST_DATABASE_URL);
    const { prisma } = await import("@/lib/prisma/prisma");
    const { dashboard } = await import("@/lib/applications/engine");
    const { getSession } = await import("@/lib/auth/session");
    const { POST } = await import("./route");
    const seed = crypto.randomUUID();
    const ids = ["owner", "applicant", "other", "reviewer"].map((s) => s + seed);
    const [owner, applicant, other, reviewer] = ids;
    try {
      for (const id of ids) {
        const isAdmin = id === owner || id === reviewer;
        await prisma.user.create({
          data: { id, isAdmin, email: `${id}@example.org`, adminProfile: isAdmin ? { create: { id } } : undefined },
        });
      }
      await prisma.adminOrganization.create({
        data: {
          id: seed,
          name: "Test",
          slug: seed,
          ownerId: owner,
          members: { create: { adminId: reviewer, permissions: ["COMMUNITY"] } },
        },
      });
      const { id } = await prisma.event.create({
        data: {
          organizationId: seed,
          name: "Test",
          description: "",
          startDate: new Date(),
          endDate: new Date(),
          status: "PUBLISHED",
        },
      });
      const post = async (user: string, body: object, eventId = id) => {
        vi.mocked(getSession).mockResolvedValueOnce(
          user ? ({ user: { id: user } } as Awaited<ReturnType<typeof getSession>>) : null,
        );
        return (
          await POST(
            new Request("https://local.dev", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(body),
            }),
            { params: Promise.resolve({ id: String(eventId) }) },
          )
        ).status;
      };
      const create = { op: "configure", version: 0, config };
      expect(await post("", create)).toBe(401);
      expect(await post(applicant, create)).toBe(403);
      expect(await post(owner, create)).toBe(200);
      const typeId = (await dashboard(id, owner, "admin")).forms[0].id;
      expect((await dashboard(id, owner, "applicant")).forms[0].config).toBeNull();
      expect((await dashboard(id, reviewer, "admin")).forms).toHaveLength(0);
      const second = await prisma.event.create({
        data: {
          organizationId: seed,
          name: "Another",
          description: "",
          startDate: new Date(),
          endDate: new Date(),
          status: "PUBLISHED",
        },
      });
      expect(await post(owner, { ...create, typeId, version: 1 }, second.id)).toBe(409);
      const draft = { op: "save", version: 1, typeId, answers: {}, revision: 0 };
      expect(await post(applicant, draft)).toBe(200);
      expect((await dashboard(id, owner, "admin", typeId)).rows).toHaveLength(0);
      expect(await post(applicant, { ...draft, op: "submit", revision: 1 })).toBe(400);
      const submit = { ...draft, op: "submit", answers: { name: "Original" } };
      const results = await Promise.all([post(applicant, { ...submit, revision: 1 }), post(other, submit)]);
      expect(results.sort()).toEqual([200, 409]);
      const submitted = (await dashboard(id, owner, "admin", typeId)).rows[0];
      const item = { id: submitted.id, revision: submitted.revision };
      const claim = { op: "claim", typeId, items: [item] };
      expect(await post(owner, { ...claim, items: [item, item] })).toBe(409);
      expect(await post(owner, claim)).toBe(200);
      expect(await post(owner, { op: "review", typeId, id: item.id, revision: item.revision + 1, release: true })).toBe(
        200,
      );
      const row = (await dashboard(id, owner, "admin", typeId)).rows[0];
      const review = { typeId, id: row.id, op: "review", revision: row.revision, status: "UNDER_REVIEW" };
      expect((await dashboard(id, reviewer, "admin", typeId)).rows).toHaveLength(0);
      expect(await post(reviewer, review)).toBe(403);
      expect(await post(owner, { ...review, status: "APPROVED" })).toBe(409);
      expect(
        await post(owner, {
          ...create,
          typeId,
          version: 1,
          config: { ...config, permission: "COMMUNITY", fields: [{ ...config.fields[0], type: "number" }] },
        }),
      ).toBe(200);
      expect((await dashboard(id, reviewer, "admin", typeId)).rows[0].form).toEqual(config.fields);
      expect(await post(reviewer, { ...review, note: "confidential", score: 0 })).toBe(200);
      const request = { ...review, status: "NEEDS_CHANGES", revision: row.revision + 1 };
      expect(await post(reviewer, request)).toBe(400);
      expect(await post(reviewer, { ...request, comment: "Please revise" })).toBe(200);
      const correction = { ...draft, version: 2, revision: row.revision + 2, answers: { name: "Private draft" } };
      expect(await post(row.userId, correction)).toBe(200);
      expect(JSON.stringify((await dashboard(id, reviewer, "admin", typeId)).rows)).not.toContain("Private draft");
      expect(await post(row.userId, { ...submit, version: 2, revision: row.revision + 3 })).toBe(200);
      expect(await post(reviewer, { ...review, revision: row.revision + 4 })).toBe(200);
      const approve = { ...review, status: "APPROVED", revision: row.revision + 5 };
      const permissions = ["COMMUNITY", "EVENT_APPROVAL"];
      const requireBoth = { ...create, typeId, version: 2, config: { ...config, permission: permissions } };
      expect(await post(owner, requireBoth)).toBe(200);
      expect((await dashboard(id, reviewer, "admin", typeId)).forms).toHaveLength(0);
      expect(await post(reviewer, approve)).toBe(403);
      const membership = { adminId_organizationId: { adminId: reviewer, organizationId: seed } };
      await prisma.adminOrganizationMembership.update({
        where: membership, data: { permissions: ["COMMUNITY", "EVENT_APPROVAL"] },
      });
      expect((await dashboard(id, reviewer, "admin", typeId)).rows).toHaveLength(1);
      await prisma.adminOrganizationMembership.update({ where: membership, data: { permissions: ["COMMUNITY"] } });
      expect(await post(owner, {
        ...requireBoth, version: 3, config: { ...requireBoth.config, permissionMode: "ANY" },
      })).toBe(200);
      expect((await dashboard(id, reviewer, "admin", typeId)).rows).toHaveLength(1);
      expect((await Promise.all([post(reviewer, approve), post(reviewer, approve)])).sort()).toEqual([200, 409]);
      const mine = await dashboard(id, row.userId, "applicant");
      expect(mine.rows).toHaveLength(0);
      expect(JSON.stringify(mine)).not.toContain("confidential");
      expect(mine.forms[0].mine?.answers).toEqual(submit.answers);
      expect(await prisma.programProposal.count({ where: { submissionId: row.id } })).toBe(1);
      const notices = await prisma.notification.findMany({ where: { userId: row.userId } });
      expect(notices.map((n) => n.body).sort()).toEqual(["APPROVED", "NEEDS_CHANGES\nPlease revise"]);
      const file = { id: "image", type: "file", label: "Photo", required: false };
      expect(await post(owner, { ...create, typeId, version: 4, config: { ...config, fields: [file] } })).toBe(200);
      expect(
        await post(owner, {
          ...create,
          typeId,
          version: 5,
          config: { ...config, fields: [file], published: false, title: "Hidden edit" },
        }),
      ).toBe(200);
      expect(JSON.stringify(await dashboard(id, row.userId, "applicant"))).not.toContain("Hidden edit");
      expect(await post(owner, { ...create, typeId, version: 6, config: { ...config, fields: [file] } })).toBe(200);
      const upload = { ...draft, version: 7, answers: { image: "data:image/png;base64,ZmFrZQ==" } };
      expect(await post(owner, upload)).toBe(400);
      const sharp = (await import("sharp")).default;
      const png = await sharp({ create: { width: 10, height: 10, channels: 3, background: "blue" } })
        .png()
        .toBuffer();
      expect(
        await post(owner, { ...upload, answers: { image: `data:image/png;base64,${png.toString("base64")}` } }),
      ).toBe(200);
      expect(await post(owner, { op: "withdraw", typeId, revision: 1 })).toBe(200);
      expect((await dashboard(id, owner, "applicant")).forms[0].mine?.status).toBe("WITHDRAWN");
      expect((await prisma.user.findUniqueOrThrow({ where: { id: row.userId } })).isAdmin).toBe(false);
      const template = dealerForm(dealerPresets[6]);
      expect(await post(owner, { ...create, config: { ...config, ...template, action: "NONE" } })).toBe(200);
      const entry = (await dashboard(id, applicant, "applicant")).forms.find((f) => f.title === template.title);
      expect(entry?.defaults.email).toBe(`${applicant}@example.org`);
      const dealer = {
        ...submit,
        typeId: entry?.id,
        answers: {
          dealer: "Artist",
          about: "Painter",
          email: "dealer@example.org",
          country: "DE",
          categories: ["Commissions"],
          products: "Art",
          size: "Full table",
          tables: 1,
          chairs: 2,
          days: ["Day 1"],
          alternatives: ["Day 2"],
          rules: true,
          merchandise: true,
          teardown: true,
          attendance: true,
          accurate: true,
        },
      };
      for (const invalid of [
        { days: [] },
        { days: ["Day 1", "Day 3"] },
        { alternatives: ["Day 1"] },
        { assistants: true },
        { categories: ["Other"] },
        { tables: 1.5 },
        { tables: 5 },
        { power: true },
        { adult: true },
        { email: "bad" },
        { reference: "data:image/png;base64,ZmFrZQ==" },
      ]) {
        expect(await post(applicant, { ...dealer, answers: { ...dealer.answers, ...invalid } })).toBe(400);
      }
      expect(await post(applicant, dealer)).toBe(200);
      const submittedDealer = (await dashboard(id, owner, "admin", entry?.id)).rows[0];
      expect(submittedDealer.answers).toEqual(dealer.answers);
      expect(submittedDealer.form).toEqual(template.fields);
    } finally {
      await prisma.event.deleteMany({ where: { organizationId: seed } });
      await prisma.adminOrganization.deleteMany({ where: { id: seed } });
      await prisma.user.deleteMany({ where: { id: { in: ids } } });
      await prisma.$disconnect();
      vi.unstubAllEnvs();
    }
  },
);
