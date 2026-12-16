export const TEMPLATE_VARIABLES = ["name", "eventName", "ticketId"] as const;
export type TemplateVariable = (typeof TEMPLATE_VARIABLES)[number];
export type TemplateValues = Record<TemplateVariable, string>;

const PLACEHOLDER = /\{\{\s*([^{}]*?)\s*\}\}/g;

/** Returns human-readable problems; an empty list means the template renders safely. */
export function validateTemplate(text: string): string[] {
  const errors: string[] = [];
  for (const [, name] of text.matchAll(PLACEHOLDER)) {
    if (!TEMPLATE_VARIABLES.includes(name as TemplateVariable)) errors.push(`Unknown placeholder "{{${name}}}"`);
  }
  const leftover = text.replace(PLACEHOLDER, "");
  if (leftover.includes("{{") || leftover.includes("}}")) errors.push("Unbalanced placeholder braces");
  return errors;
}

export function renderTemplate(text: string, values: TemplateValues) {
  return text.replace(PLACEHOLDER, (match, name: string) =>
    TEMPLATE_VARIABLES.includes(name as TemplateVariable) ? values[name as TemplateVariable] : match,
  );
}
