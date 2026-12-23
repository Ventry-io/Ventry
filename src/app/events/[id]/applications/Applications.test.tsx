import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { dealerForm, dealerPresets } from "@/lib/applications/dealers";
import Applications from "./Applications";

vi.mock("./applications.module.css", () => ({ default: { workspace: "workspace" } }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
afterEach(() => vi.unstubAllGlobals());

const data = {
  userId: "user",
  eventId: 7,
  name: "Convention",
  admin: false,
  manage: false,
  forms: [],
  page: 0,
  more: false,
  rows: [],
  filter: undefined,
  active: undefined,
};

test("owner can publish a required question without editing code", async () => {
  const post = vi.fn().mockResolvedValue({ ok: true });
  vi.stubGlobal("fetch", post);
  render(<Applications data={{ ...data, admin: true, manage: true }} />);
  expect(screen.getByRole("heading", { name: "Application forms · Convention" })).toBeInTheDocument();
  expect(screen.getByText("View applicant page")).toHaveAttribute("href", "/events/7/applications");
  fireEvent.click(screen.getByText("Create application form"));
  fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Panels" } });
  fireEvent.click(screen.getByLabelText("Publish on event"));
  fireEvent.click(screen.getByText("Add question"));
  fireEvent.change(screen.getByLabelText("Label"), { target: { value: "Talk title" } });
  fireEvent.click(screen.getByLabelText("Required"));
  expect(screen.getByLabelText("Permission rule")).toHaveValue("ALL");
  fireEvent.click(screen.getByLabelText("Event approval"));
  expect(screen.getByRole("button", { name: "Save form" })).toBeDisabled();
  fireEvent.click(screen.getByLabelText("Community"));
  fireEvent.click(screen.getByLabelText("Event approval"));
  fireEvent.change(screen.getByLabelText("Permission rule"), { target: { value: "ANY" } });
  fireEvent.click(screen.getByText("Save form"));
  await waitFor(() => expect(post).toHaveBeenCalledOnce());
  expect(JSON.parse(post.mock.calls[0][1].body)).toMatchObject({
    op: "configure",
    config: {
      title: "Panels",
      published: true,
      permission: ["COMMUNITY", "EVENT_APPROVAL"],
      permissionMode: "ANY",
      fields: [{ type: "text", label: "Talk title", required: true }],
    },
  });
});

test("applicant submits typed answers without reviewer controls", async () => {
  const post = vi.fn().mockResolvedValue({ ok: true });
  vi.stubGlobal("fetch", post);
  render(
    <Applications
      data={{
        ...data,
        forms: [
          {
            id: "panel",
            title: "Panels",
            description: "",
            version: 2,
            review: false,
            config: null,
            open: true,
            withdraw: true,
            opens: null,
            closes: null,
            mine: null,
            defaults: {},
            fields: [{ id: "duration", label: "Minutes", type: "number", required: true }],
          },
        ],
      }}
    />,
  );
  expect(screen.queryByText("Review applications")).toBeNull();
  fireEvent.click(screen.getByText("Apply"));
  fireEvent.change(screen.getByLabelText(/Minutes/), { target: { value: "30" } });
  fireEvent.click(screen.getByText("Submit application"));
  await waitFor(() => expect(post).toHaveBeenCalledOnce());
  expect(JSON.parse(post.mock.calls[0][1].body)).toEqual({
    op: "submit",
    typeId: "panel",
    version: 2,
    revision: 0,
    answers: { duration: 30 },
  });
});

test("template picker explains each preset before selection and saves customized fields in builder order", async () => {
  const post = vi.fn().mockResolvedValue({ ok: true });
  vi.stubGlobal("fetch", post);
  render(<Applications data={{ ...data, admin: true, manage: true }} />);
  const create = screen.getByRole("button", { name: "Create application form", expanded: false });
  const templates = screen.getByRole("button", { name: "Start from a template", expanded: false });
  expect(create).toBeVisible();
  expect(templates).toBeVisible();
  fireEvent.click(templates);
  expect(templates).toHaveAttribute("aria-expanded", "true");
  expect(screen.getAllByText("Use template")).toHaveLength(7);
  expect(screen.getByText(/Rotating booths/)).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Use Ainmhícon Model" }));
  expect(templates).toHaveAttribute("aria-expanded", "false");
  expect(create).toHaveAttribute("aria-expanded", "true");
  expect(screen.getByLabelText("Title")).toBeVisible();
  expect(screen.getByLabelText("Title")).toHaveValue("Dealers' Den");
  fireEvent.click(screen.getByText(/Preferred trading day/));
  fireEvent.change(await screen.findByLabelText("Maximum selections"), { target: { value: "2" } });
  fireEvent.change(screen.getByLabelText("Choices, one per line"), { target: { value: "First\nLast" } });
  fireEvent.click(screen.getByText("Move down"));
  fireEvent.click(screen.getByText("Save form"));
  await waitFor(() => expect(post).toHaveBeenCalledOnce());
  const fields = JSON.parse(post.mock.calls[0][1].body).config.fields;
  const index = fields.findIndex((f: { id: string }) => f.id === "days");
  expect(fields[index - 1].id).toBe("alternatives");
  expect(fields[index]).toMatchObject({ options: ["First", "Last"], min: 1, max: 2 });
});

test("applicant changes requested days and saves only visible details and disjoint alternatives", async () => {
  const post = vi.fn().mockResolvedValue({ ok: true });
  vi.stubGlobal("fetch", post);
  render(
    <Applications
      data={{
        ...data,
        forms: [
          {
            ...dealerForm(dealerPresets[0]),
            id: "dealer",
            version: 1,
            review: false,
            config: null,
            open: true,
            withdraw: true,
            opens: null,
            closes: null,
            mine: null,
            defaults: { email: "profile@example.org" },
          },
        ],
      }}
    />,
  );
  fireEvent.click(screen.getByText("Apply"));
  expect(screen.getByLabelText(/Contact email/)).toHaveValue("profile@example.org");
  expect(screen.queryByText("Alternative trading days")).toBeNull();
  fireEvent.change(screen.getByLabelText(/Participation/), { target: { value: "Selected days" } });
  const requested = within(screen.getByRole("group", { name: /Requested trading days/ }));
  const alternatives = within(screen.getByRole("group", { name: /Alternative trading days/ }));
  fireEvent.click(alternatives.getByLabelText("Day 2"));
  fireEvent.click(requested.getByLabelText("Day 2"));
  expect(alternatives.queryByLabelText("Day 2")).toBeNull();
  fireEvent.click(alternatives.getByLabelText("Day 1"));
  fireEvent.click(screen.getByLabelText("I need dealer assistants"));
  fireEvent.change(screen.getByLabelText(/Number of assistants/), { target: { value: "2" } });
  fireEvent.click(screen.getByLabelText("I need dealer assistants"));
  expect(screen.queryByLabelText(/Number of assistants/)).toBeNull();
  // jsdom checks the form but ignores formNoValidate on its submit button.
  const save = screen.getByRole("button", { name: "Save draft" });
  expect(save).toHaveAttribute("formnovalidate");
  fireEvent.submit((save as HTMLButtonElement).form as HTMLFormElement, { submitter: save });
  await waitFor(() => expect(post).toHaveBeenCalledOnce());
  const { answers } = JSON.parse(post.mock.calls[0][1].body);
  expect(answers).toMatchObject({ days: ["Day 2"], alternatives: ["Day 1"], assistants: false });
  expect(answers.count).toBeUndefined();
});
