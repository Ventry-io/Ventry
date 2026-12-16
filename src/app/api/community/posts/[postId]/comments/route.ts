import { type NextRequest, NextResponse } from "next/server";
import { NotificationType, PostStatus } from "@/generated/prisma";
import {
  CommunityError,
  assertNotFlooding,
  eventParticipantWhere,
  assertCanWriteInCommunity,
  assertCommunityEnabled,
  communityCommentInclude,
  loadCommunityActor,
  loadCommunityEvent,
  refreshCommunityCommentsProfilePictures,
  serializeCommunityComment,
  withFreshImageUrls,
  communityOrganizerIds,
} from "@/lib/community/server";
import { getSession } from "@/lib/auth/session";
import { isCommunityUpload } from "@/lib/supabase";
import { createNotification } from "@/lib/notifications";
import { prisma } from "@/lib/prisma/prisma";
import { createCommunityCommentSchema, listCommunityCommentsSchema } from "@/types/schemas/community";

const MAX_MENTIONS = 20;

function toErrorResponse(error: unknown, logMessage: string) {
  if (error instanceof CommunityError) {
    return NextResponse.json({ error: error.message }, { status: error.status });
  }

  console.error(logMessage, error);
  return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
}

// Mentions are stored as a stable @[[userId]] token (see CommentComposer),
// so they always resolve to whatever the mentioned user's *current*
// username is at render time, regardless of any renames since. Extracts the
// candidate ids - callers must still verify these against real users before
// trusting them, since content is client-supplied.
function parseMentionTokenIds(content: string | null | undefined): string[] {
  if (!content) return [];
  const matches = [...content.matchAll(/@\[\[([a-zA-Z0-9_-]+)\]\]/g)];
  return matches.map(m => m[1]);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// The composer only tracks a mention span (-> `@[[id]]` token) when it's
// inserted via the autocomplete dropdown or a reply prefill. A user can also
// just type a real `@someusername` by hand without ever seeing/picking a
// suggestion, so any plain `@username` still left in the content at submit
// time must be resolved here too - it should always link up if the username
// is real, not only when it happened to come from the dropdown.
async function resolvePlainMentions(content: string, eventId: number): Promise<string> {
  const withoutTokens = content.replace(/@\[\[[a-zA-Z0-9_-]+\]\]/g, "");
  const candidates = [...new Set([...withoutTokens.matchAll(/@([^\s@]+)/g)].map(m => m[1]))];
  if (candidates.length === 0) return content;

  const users = await prisma.user.findMany({
    where: { username: { in: candidates }, ...eventParticipantWhere(eventId) },
    select: { id: true, username: true },
  });

  let resolved = content;
  for (const user of users) {
    if (!user.username) continue;
    resolved = resolved.replace(
      new RegExp(`@${escapeRegExp(user.username)}(?![\\w-])`, "g"),
      `@[[${user.id}]]`,
    );
  }
  return resolved;
}

function buildCommentLink(eventId: number, postId: string, commentId: string) {
  return `/events/${eventId}#post-${postId}-comment-${commentId}`;
}

async function buildMentionedUsersMap(
  userIds: string[],
): Promise<Map<string, { id: string; name: string; username: string | null }>> {
  if (userIds.length === 0) return new Map();
  const users = await prisma.user.findMany({
    where: { id: { in: userIds } },
    select: { id: true, name: true, username: true },
  });
  return new Map(users.map(u => [u.id, { id: u.id, name: u.name ?? "User", username: u.username }]));
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ postId: string }> }) {
  try {
    const { postId } = await params;
    const searchParams = Object.fromEntries(new URL(req.url).searchParams);
    const parsed = listCommunityCommentsSchema.safeParse(searchParams);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues }, { status: 422 });
    }

    const post = await prisma.communityPost.findUnique({
      where: { id: postId },
      select: { id: true, eventId: true, status: true },
    });

    // Only approved posts are public; pending/rejected ones must not be readable or commentable by id.
    if (!post || post.status !== PostStatus.APPROVED) {
      return NextResponse.json({ error: "Post not found" }, { status: 404 });
    }

    const event = await loadCommunityEvent(post.eventId);
    assertCommunityEnabled(event);

    const comments = await prisma.communityComment.findMany({
      where: {
        postId,
        status: PostStatus.APPROVED,
        deletedAt: null,
      },
      include: communityCommentInclude,
      orderBy: { createdAt: "asc" },
      take: parsed.data.limit + 1,
      ...(parsed.data.cursor
        ? { cursor: { id: parsed.data.cursor }, skip: 1 }
        : {}),
    });

    const hasMore = comments.length > parsed.data.limit;
    const page = hasMore ? comments.slice(0, parsed.data.limit) : comments;

    const allMentionedIds = [...new Set(page.flatMap(c => c.mentionedUserIds))];
    const [mentionedUsersById, organizerIds] = await Promise.all([buildMentionedUsersMap(allMentionedIds), communityOrganizerIds(post.eventId)]);
    await refreshCommunityCommentsProfilePictures(page);

    return NextResponse.json(
      {
        comments: await withFreshImageUrls(page.map(c => serializeCommunityComment(c, mentionedUsersById, organizerIds))),
        nextCursor: hasMore ? page[page.length - 1]?.id ?? null : null,
      },
      { status: 200 },
    );
  } catch (error) {
    return toErrorResponse(error, "Error listing community comments:");
  }
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ postId: string }> }) {
  try {
    const { postId } = await params;

    const session = await getSession();
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await req.json();
    const parsed = createCommunityCommentSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues }, { status: 422 });
    }

    const post = await prisma.communityPost.findUnique({
      where: { id: postId },
      select: { id: true, eventId: true, status: true, authorId: true },
    });

    // Only approved posts are public; pending/rejected ones must not be readable or commentable by id.
    if (!post || post.status !== PostStatus.APPROVED) {
      return NextResponse.json({ error: "Post not found" }, { status: 404 });
    }

    const actor = await loadCommunityActor(session.user.id);
    if (!actor) {
      return NextResponse.json({ error: "User not found" }, { status: 403 });
    }

    const event = await loadCommunityEvent(post.eventId);
    assertCommunityEnabled(event);
    await assertCanWriteInCommunity(actor, event);
    if (!parsed.data.imageUrls.every(url => isCommunityUpload(url, event.id, actor.id))) throw new CommunityError(422, "Upload images instead of linking to them");
    await assertNotFlooding(actor.id);

    const content = parsed.data.content ? await resolvePlainMentions(parsed.data.content, post.eventId) : parsed.data.content;

    // Client-sent ids and content tokens are both untrusted: cap them (notification spam) and keep only real users.
    const candidateIds = [...new Set([...parsed.data.mentionedUserIds, ...parseMentionTokenIds(content)])].slice(0, MAX_MENTIONS);
    const mentionedUserIds = candidateIds.length === 0 ? [] : (await prisma.user.findMany({
      where: { id: { in: candidateIds }, ...eventParticipantWhere(post.eventId) },
      select: { id: true },
    })).map(u => u.id);

    const commentPending = event.communityModerated && event.communityModerateComments;

    const comment = await prisma.communityComment.create({
      data: {
        postId,
        authorId: actor.id,
        content: content || null,
        imageUrls: parsed.data.imageUrls,
        gifUrl: parsed.data.gifUrl || null,
        mentionedUserIds,
        status: commentPending ? PostStatus.PENDING : PostStatus.APPROVED,
      },
      include: communityCommentInclude,
    });

    const mentionedUsersById = await buildMentionedUsersMap(mentionedUserIds);
    await refreshCommunityCommentsProfilePictures([comment]);

    if (comment.status === PostStatus.APPROVED) {
      const commenterName = await prisma.user
        .findUnique({ where: { id: actor.id }, select: { name: true } })
        .then((u) => u?.name ?? "Someone");
      const commentUrl = buildCommentLink(post.eventId, postId, comment.id);
      const notifiedUserIds = new Set<string>();

      if (post.authorId !== actor.id) {
        notifiedUserIds.add(post.authorId);
        createNotification(
          post.authorId,
          NotificationType.COMMENT,
          `${commenterName} commented on your post`,
          undefined,
          commentUrl,
        ).catch(() => null);
      }

      const possibleReplyTargetIds = [...new Set(mentionedUserIds)].filter(
        userId => userId !== actor.id && !notifiedUserIds.has(userId),
      );

      if (possibleReplyTargetIds.length > 0) {
        const replyTargets = await prisma.communityComment.findMany({
          where: {
            postId,
            authorId: { in: possibleReplyTargetIds },
            id: { not: comment.id },
            status: PostStatus.APPROVED,
            deletedAt: null,
          },
          select: { authorId: true },
          distinct: ["authorId"],
        });

        await Promise.allSettled(
          replyTargets.map((target) => {
            notifiedUserIds.add(target.authorId);
            return createNotification(
              target.authorId,
              NotificationType.COMMENT,
              `${commenterName} replied to your comment`,
              undefined,
              commentUrl,
            );
          }),
        );

        const replyTargetIds = new Set(replyTargets.map(target => target.authorId));
        const mentionOnlyTargetIds = possibleReplyTargetIds.filter(
          userId => !replyTargetIds.has(userId),
        );

        await Promise.allSettled(
          mentionOnlyTargetIds.map(userId =>
            createNotification(
              userId,
              NotificationType.COMMENT,
              `${commenterName} mentioned you in a comment`,
              undefined,
              commentUrl,
            ),
          ),
        );
      }
    }

    return NextResponse.json(
      {
        comment: (await withFreshImageUrls([serializeCommunityComment(comment, mentionedUsersById, await communityOrganizerIds(post.eventId))]))[0],
        pending: comment.status === PostStatus.PENDING,
      },
      { status: 201 },
    );
  } catch (error) {
    return toErrorResponse(error, "Error creating community comment:");
  }
}
