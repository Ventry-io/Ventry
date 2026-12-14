import { beforeEach, expect, it, vi } from "vitest";

const freshCommunityImageUrls = vi.hoisted(() => vi.fn<(urls: string[]) => Promise<Map<string, string>>>());

vi.mock("@/lib/supabase", () => ({ freshCommunityImageUrls }));
vi.mock("@/lib/prisma/prisma", () => ({ prisma: {} }));
vi.mock("@/lib/auth/admin", () => ({ checkEventAdminAuth: vi.fn() }));
vi.mock("@/lib/user/profilePicture", () => ({ refreshSignedUrls: vi.fn() }));

import { withFreshImageUrls } from "@/lib/community/server";

beforeEach(() => { freshCommunityImageUrls.mockReset(); });

it("swaps stored image URLs in posts and their comments, keeps the rest", async () => {
  freshCommunityImageUrls.mockResolvedValue(new Map([["stored-a", "fresh-a"], ["stored-c", "fresh-c"]]));
  const posts = [{ id: "p1", imageUrls: ["stored-a", "https://example.com/b.jpg"], comments: [{ id: "c1", imageUrls: ["stored-c"] }] }];

  expect(await withFreshImageUrls(posts)).toEqual([
    { id: "p1", imageUrls: ["fresh-a", "https://example.com/b.jpg"], comments: [{ id: "c1", imageUrls: ["fresh-c"] }] },
  ]);
  expect(freshCommunityImageUrls).toHaveBeenCalledWith(["stored-a", "https://example.com/b.jpg", "stored-c"]);
});

it("skips the storage call when nothing has an image", async () => {
  const comments = [{ id: "c1", imageUrls: [] }];

  expect(await withFreshImageUrls(comments)).toBe(comments);
  expect(freshCommunityImageUrls).not.toHaveBeenCalled();
});
