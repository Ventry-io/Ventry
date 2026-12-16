import { type NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma/prisma";
import { getSession } from "@/lib/auth/session";

import { userSchema } from "@/types/user";
import { z } from "zod";

const DELETE_ACCOUNT_SESSION_MAX_AGE_MS = 15 * 60_000;

// GET: Retrieve the signed-in user's own profile. Other users' private data (email, address) is never exposed.
export async function GET(req: NextRequest) {
  try {
    const session = await getSession();
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const userId = new URL(req.url).searchParams.get("userId");
    if (userId && userId !== session.user.id) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const user = await prisma.user.findUnique({
      where: { id: session.user.id },
      select: {
        id: true,
        name: true,
        email: true,
        country: true,
        legalName: true,
        addressLine1: true,
        addressLine2: true,
        addressCity: true,
        addressState: true,
        addressPostalCode: true,
        addressCountry: true,
        profilePictures: {
          orderBy: [
            { order: 'asc' },
            { isPrimary: 'desc' },
            { createdAt: 'desc' }
          ]
        },
        bio: true,
        dateOfBirth: true,
        pronouns: true,
        showAge: true,
        showExactBirthdate: true,
        showConventions: true,
        socialLinks: true,
        createdAt: true,
        updatedAt: true,
      }
    });

    if (!user) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    return NextResponse.json(user, { status: 200 });
  } catch (error) {
    console.error("Error retrieving user:", error);
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}

// PATCH: Update user
export async function PATCH(req: NextRequest) {
  try {
    // Check authentication
    const session = await getSession();
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    if (!req.headers.get("content-type")?.includes("application/json")) {
      return NextResponse.json({ error: "Invalid content type" }, { status: 400 });
    }

    let body: { id?: string };
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
    }

    // We need userId in the request body for PATCH
    if (!body.id) {
      return NextResponse.json({ error: "User ID is required" }, { status: 400 });
    }

    const userId = body.id;
    
    // Users can only update their own profile
    if (userId !== session.user.id) {
      return NextResponse.json({ error: "Forbidden - You can only update your own profile" }, { status: 403 });
    }

    const { id: _, ...updateData } = body;

    if ("email" in updateData) {
      return NextResponse.json({ error: "Use the verified email change flow to update your email address" }, { status: 400 });
    }

    const parsed = userSchema.safeParse(updateData);
    if (!parsed.success) {
      return NextResponse.json({ error: z.treeifyError(parsed.error) }, { status: 400 });
    }

    // Check if user exists
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true }
    });

    if (!user) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    const updatedUser = await prisma.user.update({
      where: { id: userId },
      data: parsed.data,
      select: {
        id: true,
        name: true,
        email: true,
        country: true,
        legalName: true,
        addressLine1: true,
        addressLine2: true,
        addressCity: true,
        addressState: true,
        addressPostalCode: true,
        addressCountry: true,
        profilePictures: true,
        showAge: true,
        showExactBirthdate: true,
        showConventions: true,
        socialLinks: true,
        createdAt: true,
        updatedAt: true,
      }
    });

    return NextResponse.json(updatedUser, { status: 200 });
  } catch (error) {
    console.error("Error updating user:", error);
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}

// DELETE: Delete user
export async function DELETE(req: NextRequest) {
  try {
    // Check authentication
    const session = await getSession();
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const url = new URL(req.url);
    const userId = url.searchParams.get("userId");

    if (!userId) {
      return NextResponse.json({ error: "User ID is required" }, { status: 400 });
    }

    // Users can only delete their own account
    if (userId !== session.user.id) {
      return NextResponse.json({ error: "Forbidden - You can only delete your own account" }, { status: 403 });
    }

    // A session left open or stolen must not be enough for an irreversible delete.
    if (Date.now() - new Date(session.session.createdAt).getTime() > DELETE_ACCOUNT_SESSION_MAX_AGE_MS) {
      return NextResponse.json({ error: "Sign in again to delete your account. This is only possible for 15 minutes after signing in." }, { status: 403 });
    }

    // Check if user exists
    const user = await prisma.user.findUnique({
      where: { id: userId }
    });

    if (!user) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    // Delete user
    await prisma.user.delete({
      where: { id: userId }
    });

    return NextResponse.json({ message: "User deleted successfully" }, { status: 200 });
  } catch (error) {
    console.error("Error deleting user:", error);
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}
