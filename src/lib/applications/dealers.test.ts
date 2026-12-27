import { expect, test } from "vitest";
import { dealerForm, dealerPresets } from "./dealers";
import { configSchema, validateAnswers, visible, type Answers } from "./form";

const schema = configSchema.shape.fields;
test.each(dealerPresets)("$name produces an independent editable form", (preset) => {
  const first = dealerForm(preset);
  const fields = schema.parse(first.fields);
  expect(new Set(fields.map((f) => f.section)).size).toBe(6);
  expect(fields.filter((f) => f.type === "file")).toHaveLength(2);
  expect(fields.some((f) => f.id === "days")).toBe(preset.days !== "full");
  expect(fields.some((f) => f.id === "alternatives")).toBe(preset.days !== "full");
  expect(fields.some((f) => f.id === "early")).toBe("approval" in preset);
  expect(fields.some((f) => f.id === "no-show")).toBe("strict" in preset);
  first.fields.find((f) => f.id === "categories")?.options?.pop();
  first.fields.reverse();
  first.fields[0].required = false;
  expect(dealerForm(preset).fields).toEqual(fields);
  const answers: Answers = {};
  for (const f of fields.filter((f) => f.required && !f.when)) {
    answers[f.id] =
      f.type === "email"
        ? "dealer@example.org"
        : f.type === "boolean"
          ? true
          : f.type === "number"
            ? 1
            : f.type === "multi"
              ? [f.options?.[0] ?? ""]
              : (f.options?.[0] ?? "Sample");
  }
  expect(validateAnswers(fields, answers, true)).toBeUndefined();
});

test("conditions reject hidden answers, require visible details and allow incomplete drafts", () => {
  const fields = dealerForm(dealerPresets[0]).fields;
  for (const [key, value, id] of [
    ["adult", true, "restrictions"],
    ["assistants", true, "count"],
    ["power", true, "electrical"],
    ["categories", ["Other"], "other"],
  ] as const) {
    const pair = fields.filter((f) => f.id === key || f.id === id);
    const answers: Answers = { [key]: value === true ? true : [...value] };
    expect(visible(pair[1], fields, {})).toBe(false);
    expect(validateAnswers(pair, answers, false)).toBeUndefined();
    expect(validateAnswers(pair, answers, true)).toContain(pair[1].label);
    expect(validateAnswers(pair, { [id]: "unexpected" }, false)).toBeTruthy();
    expect(validateAnswers(pair, { ...answers, [id]: id === "count" ? 2 : "details" }, true)).toBeUndefined();
  }
  expect(schema.safeParse(fields.filter((f) => f.id !== "power")).success).toBe(false);
  expect(schema.safeParse([{ id: "a", label: "A", type: "boolean", when: { field: "a", value: true } }]).success).toBe(
    false,
  );
});

test("day constraints apply to requested days independently of fallback choices", () => {
  const days = (index: 5 | 6) =>
    dealerForm(dealerPresets[index]).fields.filter((f) => f.id === "days" || f.id === "alternatives");
  const single = days(6);
  const multi = days(5);
  const all = ["Day 1", "Day 2", "Day 3"];
  expect(validateAnswers(multi, { days: all }, true)).toBeUndefined();
  expect(validateAnswers(single, { days: all }, true)).toBeTruthy();
  expect(validateAnswers(single, { days: ["Day 1"], alternatives: all.slice(1) }, true)).toBeUndefined();
  for (const answers of [
    { days: [] },
    { alternatives: ["Day 2"] },
    { days: ["Day 2", "Day 2"] },
    { days: ["Unknown"] },
    { days: ["Day 1"], alternatives: ["Day 1"] },
  ]) {
    expect(validateAnswers(multi, answers as Answers, true)).toBeTruthy();
  }
  multi[0].options = ["Opening", "Middle", "Closing"];
  multi[0].min = 2;
  multi[0].max = 2;
  expect(validateAnswers(multi, { days: ["Middle"], alternatives: ["Closing"] }, true)).toBeTruthy();
  expect(validateAnswers(multi, { days: ["Opening", "Middle"], alternatives: ["Closing"] }, true)).toBeUndefined();
  expect(validateAnswers(multi, { days: multi[0].options }, true)).toBeTruthy();
  multi[0].max = 1;
  expect(schema.safeParse(multi).success).toBe(false);
});
