import { describe, expect, it } from "vitest";
import { audienceFilterSchema, buildAudienceWhere, maskRecipient } from "./audience";
import { renderTemplate, validateTemplate } from "./template";

describe("communication templates", () => {
  it("renders known placeholders", () => {
    expect(renderTemplate("Hi {{ name }}, see you at {{eventName}} (#{{ticketId}})", { name: "Ada", eventName: "Con", ticketId: "7" }))
      .toBe("Hi Ada, see you at Con (#7)");
  });

  it("rejects unknown placeholders and unbalanced braces", () => {
    expect(validateTemplate("Hi {{email}}")).toEqual(['Unknown placeholder "{{email}}"']);
    expect(validateTemplate("Hi {{name}")).toEqual(["Unbalanced placeholder braces"]);
    expect(validateTemplate("Hi name}}")).toEqual(["Unbalanced placeholder braces"]);
    expect(validateTemplate("Hi {{name}}")).toEqual([]);
  });
});

describe("audience filter", () => {
  const filter = audienceFilterSchema.parse({});

  it("always scopes to the event", () => {
    expect(buildAudienceWhere(5, filter, "TRANSACTIONAL")).toMatchObject({ eventId: 5, status: { in: ["CONFIRMED", "APPROVED"] } });
  });

  it("excludes opted-out attendees only for marketing", () => {
    expect(buildAudienceWhere(5, filter, "MARKETING")).toMatchObject({ marketingOptOut: false });
    expect(buildAudienceWhere(5, filter, "TRANSACTIONAL")).not.toHaveProperty("marketingOptOut");
  });

  it("combines optional criteria", () => {
    const where = buildAudienceWhere(5, audienceFilterSchema.parse({ productIds: ["p1"], pendingPayment: true, withoutRoomAssignment: true }), "TRANSACTIONAL");
    expect(where.AND).toHaveLength(4);
  });

  it("rejects unknown statuses", () => {
    expect(audienceFilterSchema.safeParse({ statuses: ["DELETED"] }).success).toBe(false);
  });

  it("masks recipients to first name and ticket", () => {
    expect(maskRecipient("Ada Lovelace", 3)).toEqual({ name: "Ada", ticketId: 3 });
    expect(maskRecipient(null, 3)).toEqual({ name: "Attendee", ticketId: 3 });
  });
});
