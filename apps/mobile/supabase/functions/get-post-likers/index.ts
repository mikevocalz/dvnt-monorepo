/**
 * Edge Function: get-post-likers
 * Fetch a bounded page of users who liked a post. Uses service role to bypass RLS
 * (Better Auth doesn't set auth.uid(), so client queries may miss rows).
 * Requires a verified Better Auth session (x-auth-token / Authorization).
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.112.2";
import { verifySession } from "../_shared/verify-session.ts";
import { readVisiblePostForEngagement } from "../_shared/post-engagement-access.ts";
import { projectVisiblePosts } from "../_shared/post-access.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-auth-token, sentry-trace, baggage",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Cache-Control": "private, no-store",
};

interface LikerRow {
  userId: number;
  username: string;
  avatar: string;
  displayName: string;
  likedAt: string;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  try {
    let body: { postId?: number | string; limit?: number; cursor?: { likedAt?: string; userId?: number } | null };
    try {
      body = await req.json();
    } catch {
      return new Response(JSON.stringify({ error: "Invalid JSON body" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    const postId = body?.postId != null ? String(body.postId) : null;
    if (!postId) {
      return new Response(JSON.stringify({ error: "postId is required" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const postIdInt = Number(postId);
    if (!/^\d+$/.test(postId) || !Number.isSafeInteger(postIdInt) || postIdInt <= 0) {
      return new Response(JSON.stringify({ error: "Invalid postId" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Keep the old 500-row default for older mobile clients. New clients pass
    // a smaller page size and follow the stable (created_at, user_id) cursor.
    const limit = body.limit ?? 500;
    const cursor = body.cursor;
    if (!Number.isInteger(limit) || limit < 1 || limit > 500 || (cursor && (
      typeof cursor.likedAt !== "string" ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(cursor.likedAt) ||
      !Number.isFinite(Date.parse(cursor.likedAt)) ||
      !Number.isSafeInteger(cursor.userId) || (cursor.userId ?? 0) <= 0
    ))) {
      return new Response(JSON.stringify({ error: "Invalid pagination" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!supabaseUrl || !supabaseServiceKey) {
      return new Response(
        JSON.stringify({ error: "Server configuration error" }),
        {
          status: 500,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        },
      );
    }

    const supabaseAdmin = createClient(supabaseUrl, supabaseServiceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${supabaseServiceKey}` } },
    });

    // Require a verified Better Auth session — this function reads with the
    // service role, so it must never be open.
    const authUserId = await verifySession(supabaseAdmin, req);
    if (!authUserId) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // A public visibility flag is not sufficient: private profiles, pending
    // requests, Spicy admission and blocks must match the content read gate.
    // Resolve the viewer only from the verified session, never request fields.
    const [{ data: post, error: postError }, { data: viewer, error: viewerError }] = await Promise.all([
      supabaseAdmin.from("posts")
        .select("id, author_id, visibility, is_nsfw")
        .eq("id", postIdInt).maybeSingle(),
      supabaseAdmin.from("users").select("id")
        .eq("auth_id", authUserId).maybeSingle(),
    ]);
    const viewerId = Number(viewer?.id);
    const canView = !postError && !!post && !viewerError &&
      Number.isSafeInteger(viewerId) && viewerId > 0 &&
      (await projectVisiblePosts(supabaseAdmin, [post], {
        authId: authUserId, userId: viewerId,
      })).length === 1;
    if (!canView) {
      return new Response(JSON.stringify({ error: "Post not found" }), {
        status: 404,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const { count: likesCount, error: countError } = await supabaseAdmin
      .from("likes")
      .select("user_id", { count: "exact", head: true })
      .eq("post_id", postIdInt);
    if (countError || likesCount == null) {
      return new Response(JSON.stringify({ error: "Could not load likes" }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    let query = supabaseAdmin
      .from("likes")
      .select(
        `
        user_id,
        created_at,
        user:user_id(
          id,
          username,
          first_name,
          avatar:avatar_id(url)
        )
      `,
      )
      .eq("post_id", postIdInt)
      .order("created_at", { ascending: false })
      .order("user_id", { ascending: false })
      .limit(limit + 1);
    if (cursor) {
      query = query.or(
        `created_at.lt.${cursor.likedAt},and(created_at.eq.${cursor.likedAt},user_id.lt.${cursor.userId})`,
      );
    }
    const { data, error } = await query;

    if (error) {
      console.error("[Edge:get-post-likers] Supabase error:", error);
      return new Response(JSON.stringify({ error: error.message }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const hasMore = (data || []).length > limit;
    const page = (data || []).slice(0, limit);

    // Collect user_ids that have no users row so we can resolve via Better Auth
    const missingUserIds = page
      .filter((row: any) => !row.user?.username)
      .map((row: any) => row.user_id);

    // Try to resolve missing users via Better Auth user table
    let authFallback: Record<number, { name: string }> = {};
    if (missingUserIds.length > 0) {
      // Get auth_id from users table for these IDs, then name from user table
      const { data: authUsers } = await supabaseAdmin
        .from("users")
        .select("id, auth_id")
        .in("id", missingUserIds);

      if (authUsers?.length) {
        const authIds = authUsers.map((u: any) => u.auth_id).filter(Boolean);
        const { data: betterAuthUsers } = await supabaseAdmin
          .from("user")
          .select("id, name")
          .in("id", authIds);

        if (betterAuthUsers?.length) {
          const authIdToName = new Map(
            betterAuthUsers.map((u: any) => [u.id, u.name]),
          );
          for (const au of authUsers) {
            const name = authIdToName.get(au.auth_id);
            if (name) authFallback[au.id] = { name };
          }
        }
      }
    }

    const likers: LikerRow[] = page.map((row: any) => ({
      userId: row.user_id,
      username: row.user?.username || authFallback[row.user_id]?.name || "User",
      avatar: row.user?.avatar?.url || "",
      displayName:
        row.user?.first_name ||
        row.user?.username ||
        authFallback[row.user_id]?.name ||
        "User",
      likedAt: row.created_at,
    }));

    // Reading a capped page must NEVER write that page length to posts.likes_count.
    // The existing database trigger owns counts; this response reports an exact
    // total independently of pagination, without mutating any post.
    const last = likers[likers.length - 1];
    const nextCursor = hasMore && last
      ? { likedAt: last.likedAt, userId: last.userId }
      : null;
    // Recheck fresh metadata/relationships after the privileged page reads.
    if (!await readVisiblePostForEngagement(supabaseAdmin, postIdInt, {
      authId: authUserId, userId: viewerId,
    })) {
      return new Response(JSON.stringify({ error: "Post not found" }), {
        status: 404,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    return new Response(JSON.stringify({ likers, likesCount, nextCursor }), {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err) {
    console.error("[Edge:get-post-likers] Unexpected error:", err);
    return new Response(
      JSON.stringify({ error: "An unexpected error occurred" }),
      {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      },
    );
  }
});
