import type { Field } from "./form";

export const dealerPresets = [
  {
    name: "Generic Dealers' Den",
    description: "Flexible participation, booth preferences and optional assistants. Set your own attendance policy.",
    days: "flexible",
  },
  {
    name: "Eurofurence Model",
    description:
      "Full-duration booth with flexible personal attendance. Dealers can list planned absences and bring assistants.",
    days: "full",
    encouraged: true,
  },
  {
    name: "NordicFuzzCon Model",
    description: "Full-duration booth with setup deadlines, no-show rules and approval for early teardown.",
    days: "full",
    strict: true,
    approval: true,
  },
  {
    name: "EAST Model",
    description:
      "Fixed booth for the whole event. Standard merchandise and setup questions with a configurable attendance policy.",
    days: "full",
  },
  {
    name: "Flüüfff Model",
    description:
      "Full-duration booth with flexible attendance, planned absences and prior approval for early teardown.",
    days: "full",
    encouraged: true,
    approval: true,
  },
  {
    name: "ConFuzzled Model",
    description:
      "Request one or more days, including the full run. Set participation limits and collect fallback days separately.",
    days: "multiple",
  },
  {
    name: "Ainmhícon Model",
    description:
      "Rotating booths for more dealers. Request exactly one trading day and list alternatives for that day.",
    days: "single",
  },
] as const;

export function dealerForm(preset: (typeof dealerPresets)[number]) {
  const fields: Field[] = [];
  let section = "Dealer information";
  function add(
    id: string,
    label: string,
    type: Field["type"] = "text",
    required = false,
    settings: Partial<Field> = {},
  ) {
    fields.push({ section, id, label, type, required, ...settings });
  }
  const checked = (field: string) => ({ field, value: true as const });
  add("dealer", "Dealer, business or artist name", "text", true, { profile: "name" });
  add("legal", "Legal name");
  add("about", "Describe your business or work", "textarea", true);
  add("email", "Contact email", "email", true, { profile: "email" });
  add("country", "Country", "text", true, { profile: "country" });
  add("website", "Website", "url");
  add("social", "Social media links", "textarea");
  add("portfolio", "Portfolio or online shop", "url");
  add("experience", "Previous Dealers' Den experience", "textarea");

  section = "Products and merchandise";
  add("categories", "Product categories", "multi", true, {
    options: [
      "Traditional artwork",
      "Digital artwork",
      "Prints and posters",
      "Stickers and badges",
      "Fursuits and fursuit parts",
      "Clothing and accessories",
      "Plushies",
      "Handmade merchandise",
      "3D-printed products",
      "Books and comics",
      "Commissions",
      "Other",
    ],
  });
  add("other", "Describe other products", "textarea", true, { when: { field: "categories", value: "Other" } });
  add("products", "Describe the products you plan to sell", "textarea", true);
  add("examples", "Product or portfolio example", "file");
  add("adult", "I plan to sell adult (18+) merchandise", "boolean");
  add("restrictions", "Describe restricted items and how you will display them", "textarea", true, {
    when: checked("adult"),
  });

  section = "Booth requirements";
  add("size", "Preferred booth or table size", "select", true, {
    options: ["Half table", "Full table", "Double table", "Booth"],
  });
  add("tables", "Number of tables", "number", true, { integer: true, min: 1, max: 4 });
  add("chairs", "Number of chairs", "number", true, { integer: true, min: 0, max: 6 });
  add("power", "Electricity required", "boolean");
  add("electrical", "Equipment, sockets and power requirements", "textarea", true, { when: checked("power") });
  add("placement", "Placement preference", "select", false, { options: ["No preference", "Wall", "Corner"] });
  add("access", "Accessibility requirements", "textarea");
  add("space", "Additional space requirements", "textarea");
  add("equipment", "Equipment requested", "multi", false, { options: ["Display grid", "Lighting", "Table covering"] });
  add("setup", "Special equipment or setup requirements", "textarea");
  add("reference", "Planned booth setup image", "file");
  add("notes", "Additional booth notes", "textarea");

  section = "Dealer assistants";
  add("assistants", "I need dealer assistants", "boolean");
  add("count", "Number of assistants", "number", true, { integer: true, min: 1, max: 4, when: checked("assistants") });
  add("helpers", "Assistant names and roles", "textarea", false, { when: checked("assistants") });
  add("helper-notes", "Additional assistant notes", "textarea", false, { when: checked("assistants") });

  section = "Availability";
  const single = preset.days === "single";
  if (preset.days === "full") {
    add("duration", "I am applying for a booth for the full Dealers' Den duration.", "boolean", true);
  } else {
    const flexible = preset.days === "flexible";
    if (flexible)
      add("participation", "Participation", "select", true, { options: ["Full duration", "Selected days"] });
    add("days", single ? "Preferred trading day" : "Requested trading days", "multi", true, {
      options: ["Day 1", "Day 2", "Day 3"],
      ...(flexible ? { when: { field: "participation", value: "Selected days" } } : {}),
      min: 1,
      ...(single ? { max: 1 } : {}),
      description: single
        ? "Booth allocation is limited to one trading day."
        : "Select all available days to request the full duration.",
    });
    add("alternatives", "Alternative trading days", "multi", false, {
      alternativesFor: "days",
      description: "Fallback choices only. These replace requested days and do not increase your requested duration.",
    });
  }
  add("availability", "Setup and teardown availability", "textarea", "strict" in preset);
  add("absences", "strict" in preset ? "Expected late arrival or early departure" : "Planned absences", "textarea");

  section = "Agreements";
  const agree = (id: string, label: string) => add(id, label, "boolean", true);
  agree("rules", "I accept the Dealers' Den rules.");
  agree("merchandise", "I accept the merchandise restrictions.");
  agree(
    "teardown",
    single
      ? "I accept daily setup and teardown requirements for my trading day."
      : preset.days === "full"
        ? "I accept the setup and teardown requirements."
        : "I accept setup and teardown requirements for each selected day.",
  );
  agree(
    "attendance",
    "encouraged" in preset
      ? "I understand substantial attendance is encouraged. Continuous personal attendance is not required."
      : "I accept the attendance policy for my participation.",
  );
  if ("strict" in preset) {
    agree("deadline", "I will meet the required setup deadline and report any delays.");
    agree("no-show", "I accept the no-show policy and the attendance requirements.");
  }
  if ("approval" in preset) agree("early", "I understand early teardown requires prior approval.");
  agree("accurate", "I confirm that the information provided is accurate.");
  return {
    title: "Dealers' Den",
    description:
      (single
        ? "Apply for one trading day. "
        : preset.days === "full"
          ? "Apply for a booth for the full duration. "
          : "Choose your preferred trading days. ") +
      "Preferences are requests only. Submitting this application does not reserve a booth, trading days or equipment.",
    fields,
  };
}
