// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({
  session: vi.fn(),
  user: { findUnique: vi.fn(), findMany: vi.fn() },
  event: { findUnique: vi.fn() },
  registration: { findFirst: vi.fn() },
  post: { findUnique: vi.fn(), count: vi.fn(async () => 0) },
  comment: { create: vi.fn(), count: vi.fn(async () => 0), findMany: vi.fn(async () => []) },
}));
vi.mock("@/lib/prisma/prisma", () => ({
  prisma: { user: m.user, event: m.event, registration: m.registration, communityPost: m.post, communityComment: m.comment },
}));
vi.mock("@/lib/auth/session", () => ({ getSession: m.session }));
vi.mock("@/lib/notifications", () => ({ createNotification: vi.fn() }));
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({ storage: { from: () => ({ createSignedUrls: async () => ({ data: [], error: null }) }) } }),
}));
import { POST } from "./route";

const UPLOAD = "https://abc.supabase.co/storage/v1/object/sign/pictures/community/7/user-1/community-1-abc.jpg?token=t";
const comment = (body: unknown) =>
  POST(new NextRequest("http://localhost/api/community/posts/post-1/comments", { method: "POST", body: JSON.stringify(body) }), {
    params: Promise.resolve({ postId: "post-1" }),
  });

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("SUPABASE_URL", "https://abc.supabase.co");
  vi.stubEnv("SUPABASE_API_KEY", "test-key");
  vi.stubEnv("SUPABASE_BUCKET_ID", "pictures");
  m.session.mockResolvedValue({ user: { id: "user-1" } });
  m.post.findUnique.mockResolvedValue({ id: "post-1", eventId: 7, status: "APPROVED", authorId: "user-1" });
  m.user.findUnique.mockResolvedValue({ id: "user-1", name: "Jamie", isAdmin: false, adminProfile: null });
  m.user.findMany.mockResolvedValue([]);
  m.registration.findFirst.mockResolvedValue({ id: "reg-1" });
  m.event.findUnique.mockResolvedValue({
    id: 7, ownerId: "admin-owner", endDate: new Date("2099-01-01"), communityEnabled: true, communityOpenAfterEnd: true,
    communityModerated: false, communityModerateComments: false, communityAttendeesOnly: true,
  });
  m.comment.create.mockImplementation(async ({ data }) => ({
    id: "comment-1", createdAt: new Date(), updatedAt: new Date(), deletedAt: null,
    author: { id: "user-1", name: "Jamie", username: "jamie", image: null, profilePictures: [] }, ...data,
  }));
});

describe("POST /api/community/posts/[postId]/comments", () => {
  it("stores the author's own upload and a Giphy GIF", async () => {
    const response = await comment({ imageUrls: [UPLOAD], gifUrl: "https://media2.giphy.com/media/abc/giphy.gif" });
    expect(response.status).toBe(201);
    expect(m.comment.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ imageUrls: [UPLOAD], gifUrl: "https://media2.giphy.com/media/abc/giphy.gif" }),
    }));
  });

  it.each([
    ["an image on another host", { imageUrls: ["https://tracker.example/pixel.png"] }],
    ["another author's upload", { imageUrls: [UPLOAD.replace("/user-1/", "/user-2/")] }],
    ["a GIF outside Giphy", { gifUrl: "https://tracker.example/pixel.gif" }],
    ["a GIF on a look-alike host", { gifUrl: "https://media.giphy.com.tracker.example/a.gif" }],
    ["a GIF over plain http", { gifUrl: "http://media.giphy.com/a.gif" }],
  ])("rejects %s", async (_name, body) => {
    expect((await comment(body)).status).toBe(422);
    expect(m.comment.create).not.toHaveBeenCalled();
  });

  it("resolves typed @usernames only among the event's participants", async () => {
    m.user.findMany.mockImplementation(async ({ where }) => (where.username ? [{ id: "user-2", username: "fox" }] : [{ id: "user-2" }]));
    expect((await comment({ content: "hi @fox and @stranger" })).status).toBe(201);
    const lookup = m.user.findMany.mock.calls.find(([args]) => args.where.username)?.[0];
    expect(lookup.where).toEqual({
      username: { in: ["fox", "stranger"] },
      OR: expect.arrayContaining([{ registrations: { some: { eventId: 7, status: { not: "CANCELLED" } } } }]),
    });
    expect(m.comment.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ content: "hi @[[user-2]] and @stranger" }) }));
  });
});
