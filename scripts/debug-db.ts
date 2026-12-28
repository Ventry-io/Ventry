import "dotenv/config";
import { createPrismaClient } from "../src/lib/prisma/client";

type PrismaClientInstance = ReturnType<typeof createPrismaClient>;

const args = process.argv.slice(2);
const command = args.find((arg) => !arg.startsWith("-")) ?? "overview";
const selectedCommand = command === "markdown" || command === "md" ? "overview" : command;
const outputJson = args.includes("--json");
const outputMarkdown = args.includes("--markdown") || args.includes("--md") || command === "markdown" || command === "md";

const usage = `
Usage:
  npm run db:debug
  npm run db:debug -- overview
  npm run db:debug -- admins
  npm run db:debug -- orgs
  npm run db:debug -- events
  npm run db:debug -- memberships
  npm run db:debug -- --json
  npm run db:debug -- --markdown
  npm run db:debug -- events --markdown

Shows admin users, admin organizations, organization memberships, and event ownership.
This script is read-only.
`;

if (args.includes("--help") || args.includes("-h")) {
  console.log(usage.trim());
  process.exit(0);
}

async function main() {
  const prisma = createPrismaClient();

  try {
    const data = await loadDebugData(prisma);

    if (outputJson) {
      console.log(JSON.stringify(data, null, 2));
      return;
    }

    if (outputMarkdown) {
      console.log(renderMarkdown(data, selectedCommand));
      return;
    }

    console.log(`Database: ${formatDatabaseUrl(process.env.DATABASE_URL)}`);
    console.log(
      `Admins: ${data.admins.length} | Organizations: ${data.organizations.length} | Events: ${data.events.length}`,
    );

    switch (selectedCommand) {
      case "overview":
      case "all":
        printAdmins(data);
        printOrganizations(data);
        printMemberships(data);
        printEvents(data);
        printUnassignedEvents(data);
        break;
      case "admins":
        printAdmins(data);
        printDirectAdminEvents(data);
        break;
      case "orgs":
      case "organizations":
        printOrganizations(data);
        printMemberships(data);
        break;
      case "events":
        printEvents(data);
        printUnassignedEvents(data);
        break;
      case "memberships":
        printMemberships(data);
        break;
      default:
        console.error(`Unknown command: ${selectedCommand}`);
        console.error(usage.trim());
        process.exitCode = 1;
    }
  } finally {
    await prisma.$disconnect();
  }
}

async function loadDebugData(prisma: PrismaClientInstance) {
  const [admins, organizations, events] = await Promise.all([
    prisma.admin.findMany({
      orderBy: { createdAt: "asc" },
      select: {
        id: true,
        type: true,
        stripeConnectId: true,
        createdAt: true,
        updatedAt: true,
        user: {
          select: {
            id: true,
            email: true,
            name: true,
            isAdmin: true,
            emailVerified: true,
          },
        },
        eventsOwned: {
          orderBy: [{ startDate: "asc" }, { id: "asc" }],
          select: {
            id: true,
            name: true,
            status: true,
            startDate: true,
            endDate: true,
            ownerId: true,
            organizationId: true,
          },
        },
        organizationsOwned: {
          orderBy: { name: "asc" },
          select: {
            id: true,
            name: true,
            slug: true,
            _count: {
              select: {
                members: true,
                events: true,
              },
            },
          },
        },
        organizationMemberships: {
          orderBy: { joinedAt: "asc" },
          select: {
            permissions: true,
            joinedAt: true,
            organization: {
              select: {
                id: true,
                name: true,
                slug: true,
              },
            },
          },
        },
      },
    }),
    prisma.adminOrganization.findMany({
      orderBy: { name: "asc" },
      select: {
        id: true,
        name: true,
        slug: true,
        description: true,
        createdAt: true,
        updatedAt: true,
        owner: {
          select: {
            id: true,
            user: {
              select: {
                id: true,
                email: true,
                name: true,
              },
            },
          },
        },
        members: {
          orderBy: { joinedAt: "asc" },
          select: {
            permissions: true,
            joinedAt: true,
            admin: {
              select: {
                id: true,
                type: true,
                user: {
                  select: {
                    id: true,
                    email: true,
                    name: true,
                    isAdmin: true,
                  },
                },
              },
            },
          },
        },
        events: {
          orderBy: [{ startDate: "asc" }, { id: "asc" }],
          select: {
            id: true,
            name: true,
            status: true,
            startDate: true,
            endDate: true,
            ownerId: true,
            organizationId: true,
          },
        },
        _count: {
          select: {
            members: true,
            events: true,
            invitations: true,
          },
        },
      },
    }),
    prisma.event.findMany({
      orderBy: [{ startDate: "asc" }, { id: "asc" }],
      select: {
        id: true,
        name: true,
        status: true,
        startDate: true,
        endDate: true,
        ownerId: true,
        organizationId: true,
        owner: {
          select: {
            id: true,
            type: true,
            user: {
              select: {
                id: true,
                email: true,
                name: true,
              },
            },
          },
        },
        organization: {
          select: {
            id: true,
            name: true,
            slug: true,
            owner: {
              select: {
                id: true,
                user: {
                  select: {
                    email: true,
                    name: true,
                  },
                },
              },
            },
          },
        },
        _count: {
          select: {
            products: true,
            registrations: true,
            supportTickets: true,
          },
        },
      },
    }),
  ]);

  return {
    admins,
    organizations,
    events,
  };
}

type DebugData = Awaited<ReturnType<typeof loadDebugData>>;
type UserSummary = {
  email: string;
  name: string | null;
};

function renderMarkdown(data: DebugData, selectedCommand: string) {
  const lines = [
    "# Database Ownership Debug",
    "",
    `- Database: \`${formatDatabaseUrl(process.env.DATABASE_URL)}\``,
    `- Admins: ${data.admins.length}`,
    `- Organizations: ${data.organizations.length}`,
    `- Events: ${data.events.length}`,
  ];

  switch (selectedCommand) {
    case "overview":
    case "all":
      lines.push(
        "",
        renderAdminsMarkdown(data),
        "",
        renderOrganizationsMarkdown(data),
        "",
        renderMembershipsMarkdown(data),
        "",
        renderEventsMarkdown(data),
        "",
        renderUnassignedEventsMarkdown(data),
      );
      break;
    case "admins":
      lines.push("", renderAdminsMarkdown(data), "", renderDirectAdminEventsMarkdown(data));
      break;
    case "orgs":
    case "organizations":
      lines.push("", renderOrganizationsMarkdown(data), "", renderMembershipsMarkdown(data));
      break;
    case "events":
      lines.push("", renderEventsMarkdown(data), "", renderUnassignedEventsMarkdown(data));
      break;
    case "memberships":
      lines.push("", renderMembershipsMarkdown(data));
      break;
    default:
      return `Unknown command: ${selectedCommand}\n\n${usage.trim()}`;
  }

  return lines.join("\n").trimEnd();
}

function renderAdminsMarkdown(data: DebugData) {
  return markdownTable("Admins", [
    ["Admin ID", "Type", "User ID", "User", "User isAdmin", "Email verified", "Direct events", "Orgs owned", "Org memberships", "Stripe", "Created"],
    ...data.admins.map((admin) => [
      admin.id,
      admin.type,
      admin.user.id,
      formatUser(admin.user),
      admin.user.isAdmin,
      admin.user.emailVerified,
      admin.eventsOwned.length,
      admin.organizationsOwned.length,
      admin.organizationMemberships.length,
      admin.stripeConnectId ? "yes" : "no",
      formatDate(admin.createdAt),
    ]),
  ]);
}

function renderOrganizationsMarkdown(data: DebugData) {
  return markdownTable("Organizations", [
    ["Org ID", "Name", "Slug", "Owner admin ID", "Owner", "Members", "Events", "Invitations", "Created"],
    ...data.organizations.map((org) => [
      org.id,
      org.name,
      org.slug,
      org.owner.id,
      formatUser(org.owner.user),
      org._count.members,
      org._count.events,
      org._count.invitations,
      formatDate(org.createdAt),
    ]),
  ]);
}

function renderMembershipsMarkdown(data: DebugData) {
  const rows = data.organizations.flatMap((org) =>
    org.members.map((membership) => [
      `${org.name} (${org.slug})`,
      org.id,
      membership.admin.id,
      formatUser(membership.admin.user),
      membership.admin.type,
      membership.admin.user.isAdmin,
      formatPermissions(membership.permissions),
      formatDate(membership.joinedAt),
    ]),
  );

  if (rows.length === 0) return "## Organization Memberships\n\nNo organization memberships found.";

  return markdownTable("Organization Memberships", [
    ["Organization", "Org ID", "Admin ID", "Admin", "Admin type", "User isAdmin", "Permissions", "Joined"],
    ...rows,
  ]);
}

function renderDirectAdminEventsMarkdown(data: DebugData) {
  const rows = data.admins.flatMap((admin) =>
    admin.eventsOwned.map((event) => [
      admin.id,
      formatUser(admin.user),
      event.id,
      event.name,
      event.status,
      formatDate(event.startDate),
      event.organizationId ?? "-",
    ]),
  );

  if (rows.length === 0) return "## Direct Admin Event Ownership\n\nNo directly owned admin events found.";

  return markdownTable("Direct Admin Event Ownership", [
    ["Admin ID", "Admin", "Event ID", "Event", "Status", "Starts", "Organization ID"],
    ...rows,
  ]);
}

function renderEventsMarkdown(data: DebugData) {
  return markdownTable("Events", [
    [
      "Event ID",
      "Name",
      "Status",
      "Starts",
      "Ends",
      "Owner admin ID",
      "Owner",
      "Organization ID",
      "Organization",
      "Org owner",
      "Registrations",
      "Products",
      "Support tickets",
      "Belongs to",
    ],
    ...data.events.map((event) => [
      event.id,
      event.name,
      event.status,
      formatDate(event.startDate),
      formatDate(event.endDate),
      event.ownerId ?? "-",
      event.owner ? formatUser(event.owner.user) : "-",
      event.organizationId ?? "-",
      event.organization ? `${event.organization.name} (${event.organization.slug})` : "-",
      event.organization ? formatUser(event.organization.owner.user) : "-",
      event._count.registrations,
      event._count.products,
      event._count.supportTickets,
      describeEventOwnership(event),
    ]),
  ]);
}

function renderUnassignedEventsMarkdown(data: DebugData) {
  const unassignedEvents = data.events.filter((event) => !event.ownerId && !event.organizationId);

  if (unassignedEvents.length === 0) {
    return "## Unassigned Events\n\nNo events without an admin owner or organization.";
  }

  return markdownTable("Unassigned Events", [
    ["Event ID", "Name", "Status", "Starts"],
    ...unassignedEvents.map((event) => [event.id, event.name, event.status, formatDate(event.startDate)]),
  ]);
}

function markdownTable(title: string, rows: unknown[][]) {
  const [headers, ...body] = rows;

  if (!headers || headers.length === 0) return `## ${title}`;

  const headerLine = `| ${headers.map(formatMarkdownCell).join(" | ")} |`;
  const separatorLine = `| ${headers.map(() => "---").join(" | ")} |`;
  const bodyLines = body.map((row) => `| ${row.map(formatMarkdownCell).join(" | ")} |`);

  if (bodyLines.length === 0) return `## ${title}\n\nNo rows found.`;

  return [`## ${title}`, "", headerLine, separatorLine, ...bodyLines].join("\n");
}

function formatMarkdownCell(value: unknown) {
  return String(value ?? "-")
    .replaceAll("\\", "\\\\")
    .replaceAll("|", "\\|")
    .replaceAll("\n", "<br>");
}

function printAdmins(data: DebugData) {
  printSection("Admins");
  console.table(
    data.admins.map((admin) => ({
      adminId: admin.id,
      type: admin.type,
      userId: admin.user.id,
      user: formatUser(admin.user),
      isAdminFlag: admin.user.isAdmin,
      emailVerified: admin.user.emailVerified,
      directEvents: admin.eventsOwned.length,
      orgsOwned: admin.organizationsOwned.length,
      orgMemberships: admin.organizationMemberships.length,
      stripe: admin.stripeConnectId ? "yes" : "no",
      createdAt: formatDate(admin.createdAt),
    })),
  );
}

function printOrganizations(data: DebugData) {
  printSection("Organizations");
  console.table(
    data.organizations.map((org) => ({
      orgId: org.id,
      name: org.name,
      slug: org.slug,
      ownerAdminId: org.owner.id,
      owner: formatUser(org.owner.user),
      members: org._count.members,
      events: org._count.events,
      invitations: org._count.invitations,
      createdAt: formatDate(org.createdAt),
    })),
  );
}

function printMemberships(data: DebugData) {
  printSection("Organization memberships");
  const rows = data.organizations.flatMap((org) =>
    org.members.map((membership) => ({
      org: `${org.name} (${org.slug})`,
      orgId: org.id,
      adminId: membership.admin.id,
      admin: formatUser(membership.admin.user),
      adminType: membership.admin.type,
      userIsAdmin: membership.admin.user.isAdmin,
      permissions: formatPermissions(membership.permissions),
      joinedAt: formatDate(membership.joinedAt),
    })),
  );

  if (rows.length === 0) {
    console.log("No organization memberships found.");
    return;
  }

  console.table(rows);
}

function printDirectAdminEvents(data: DebugData) {
  printSection("Direct admin event ownership");
  const rows = data.admins.flatMap((admin) =>
    admin.eventsOwned.map((event) => ({
      adminId: admin.id,
      admin: formatUser(admin.user),
      eventId: event.id,
      event: event.name,
      status: event.status,
      starts: formatDate(event.startDate),
      organizationId: event.organizationId ?? "-",
    })),
  );

  if (rows.length === 0) {
    console.log("No directly owned admin events found.");
    return;
  }

  console.table(rows);
}

function printEvents(data: DebugData) {
  printSection("Events");
  console.table(
    data.events.map((event) => ({
      eventId: event.id,
      name: event.name,
      status: event.status,
      starts: formatDate(event.startDate),
      ends: formatDate(event.endDate),
      ownerAdminId: event.ownerId ?? "-",
      owner: event.owner ? formatUser(event.owner.user) : "-",
      organizationId: event.organizationId ?? "-",
      organization: event.organization ? `${event.organization.name} (${event.organization.slug})` : "-",
      orgOwner: event.organization ? formatUser(event.organization.owner.user) : "-",
      registrations: event._count.registrations,
      products: event._count.products,
      supportTickets: event._count.supportTickets,
      belongsTo: describeEventOwnership(event),
    })),
  );
}

function printUnassignedEvents(data: DebugData) {
  const unassignedEvents = data.events.filter((event) => !event.ownerId && !event.organizationId);

  printSection("Unassigned events");
  if (unassignedEvents.length === 0) {
    console.log("No events without an admin owner or organization.");
    return;
  }

  console.table(
    unassignedEvents.map((event) => ({
      eventId: event.id,
      name: event.name,
      status: event.status,
      starts: formatDate(event.startDate),
    })),
  );
}

function describeEventOwnership(event: DebugData["events"][number]) {
  if (event.organization && event.owner) return "organization + admin owner";
  if (event.organization) return "organization";
  if (event.owner) return "admin owner";
  return "unassigned";
}

function printSection(title: string) {
  console.log("");
  console.log(`== ${title} ==`);
}

function formatUser(user: UserSummary) {
  return user.name ? `${user.name} <${user.email}>` : user.email;
}

function formatPermissions(permissions: string[]) {
  return permissions.length > 0 ? permissions.join(", ") : "-";
}

function formatDate(date: Date) {
  return date.toISOString().replace(".000Z", "Z");
}

function formatDatabaseUrl(databaseUrl: string | undefined) {
  if (!databaseUrl) return "DATABASE_URL is not set";

  try {
    const url = new URL(databaseUrl);
    if (url.password) url.password = "***";
    return url.toString();
  } catch {
    return databaseUrl;
  }
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
