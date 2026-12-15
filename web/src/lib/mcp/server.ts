import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { z } from "zod";
import { getAdminDb } from "@/lib/firebase-admin";
import {
  createForm,
  createPost,
  getAllClubs,
  getAllForms,
  getAllPosts,
  getAllSiteContent,
  getForm,
  getFormResponses,
  getPostById,
  getUsersByIds,
  updateForm,
  updatePost,
  updateSiteContent,
} from "@/lib/firestore";
import { resolveClubDisplayName } from "@/lib/club-name";
import { CHARTER_DOCUMENTS } from "@/lib/charter-documents";
import { FORM_TEMPLATES, getFormTemplate } from "@/lib/form-templates";
import { ImageUploadValidationError, signAdminImageUpload } from "@/lib/image-upload-signing";
import {
  revalidateFormPaths as revalidateFormPathsUnsafe,
  revalidatePostPaths as revalidatePostPathsUnsafe,
  revalidateSiteContentPaths as revalidateSiteContentPathsUnsafe,
} from "@/lib/isr";
import { writeMcpAuditLog } from "@/lib/mcp/audit";
import {
  canChangeFormStatus,
  canChangePostVisibility,
  canDeleteForm,
  canDeletePost,
  canEditForm,
  canEditPost,
  type PolicyDecision,
} from "@/lib/mcp/policy";
import {
  createFormInput,
  createPostInput,
  idSchema,
  slugSchema,
  stripUndefined,
  updateFormInput,
  updatePostInput,
  withFieldOrder,
  type McpFormFieldInput,
} from "@/lib/mcp/schemas";
import { hasScope, MCP_SCOPE_DESCRIPTIONS, type McpScope } from "@/lib/mcp/scopes";
import type { McpAuthContext } from "@/lib/mcp/tokens";
import type { Form, Post } from "@/types";

const SERVER_INSTRUCTIONS = `這是成大社聯會（NCKU-CA）網站的後台 MCP server。

使用原則：
1. 先用 whoami 確認這把金鑰有哪些權限；沒有權限的工具不會出現在清單中。
2. 新文章、新表單一律先建成草稿（draft），請管理員在後台預覽確認後再發布。
3. 只有在使用者明確要求時，才呼叫 publish_post、set_form_status 或 update_site_content 這類會立即影響公開網站的工具。
4. 刪除只限草稿；已公開的內容請交給管理員在後台處理。
5. 所有操作都會記錄在稽核紀錄中。`;

class ToolDenied extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ToolDenied";
  }
}

class ToolInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ToolInputError";
  }
}

function enforce(decision: PolicyDecision): void {
  if (!decision.allowed) throw new ToolDenied(decision.reason);
}

/** Firestore Timestamp 轉成 ISO 字串，讓 agent 拿到可讀的時間 */

/**
 * 資料已寫入後才刷新快取；刷新失敗只記錄，不讓代理人以為寫入失敗而重試（避免重複建立）。
 */
function bestEffort<A extends unknown[]>(fn: (...args: A) => void) {
  return (...args: A) => {
    try {
      fn(...args);
    } catch (error) {
      console.error("[mcp] 快取刷新失敗", error);
    }
  };
}

const revalidatePostPaths = bestEffort(revalidatePostPathsUnsafe);
const revalidateFormPaths = bestEffort(revalidateFormPathsUnsafe);
const revalidateSiteContentPaths = bestEffort(revalidateSiteContentPathsUnsafe);

export function toPlain(value: unknown): unknown {
  if (value instanceof Timestamp) return value.toDate().toISOString();
  if (Array.isArray(value)) return value.map(toPlain);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
      out[key] = toPlain(v);
    }
    return out;
  }
  return value;
}

function jsonResult(data: unknown): CallToolResult {
  return { content: [{ type: "text", text: JSON.stringify(toPlain(data), null, 2) }] };
}

function errorResult(message: string): CallToolResult {
  return { isError: true, content: [{ type: "text", text: message }] };
}

function excerpt(markdown: unknown, length = 160): string {
  const text = typeof markdown === "string" ? markdown.replace(/\s+/g, " ").trim() : "";
  return text.length > length ? `${text.slice(0, length)}…` : text;
}

async function assertSlugAvailable(slug: string, excludePostId?: string): Promise<void> {
  const snapshot = await getAdminDb()
    .collection("posts")
    .where("slug", "==", slug)
    .limit(2)
    .get();
  if (snapshot.docs.some((doc) => doc.id !== excludePostId)) {
    throw new ToolInputError(`Slug「${slug}」已被其他文章使用，請換一個`);
  }
}

type ToolHandler<A> = (args: A) => Promise<{ data: unknown; targetId?: string | null }>;

/**
 * 依金鑰權限建立 MCP server。沒有權限的工具不註冊（agent 看不到），
 * 每個工具內部仍會再檢查一次權限與資料狀態。
 */
/**
 * 在 transaction 內再確認一次狀態沒變才寫入。
 * 避免代理人讀取時還是草稿、管理員剛好在寫入前發布，草稿權限就改到已公開的內容。
 */
async function writeIfStatusUnchanged(
  collection: "posts" | "forms",
  id: string,
  expectedStatus: string,
  write: (tx: FirebaseFirestore.Transaction, ref: FirebaseFirestore.DocumentReference) => void,
): Promise<void> {
  const db = getAdminDb();
  const ref = db.collection(collection).doc(id);
  await db.runTransaction(async (tx) => {
    const snapshot = await tx.get(ref);
    if (!snapshot.exists) throw new ToolInputError("找不到這筆資料");
    if (snapshot.data()?.status !== expectedStatus) {
      throw new ToolInputError("狀態剛被其他人改變，請重新讀取後再試");
    }
    write(tx, ref);
  });
}

export function buildMcpServer(context: McpAuthContext): McpServer {
  const server = new McpServer(
    { name: "nckuca-admin", version: "1.0.0" },
    { instructions: SERVER_INSTRUCTIONS, capabilities: { tools: {} } },
  );
  const scopes = context.scopes;
  const can = (scope: McpScope) => hasScope(scopes, scope);

  function run<A>(tool: string, handler: ToolHandler<A>) {
    return async (args: A): Promise<CallToolResult> => {
      try {
        const { data, targetId } = await handler(args);
        await writeMcpAuditLog({ context, tool, args, outcome: "ok", targetId });
        return jsonResult(data);
      } catch (error) {
        const denied = error instanceof ToolDenied;
        const expected =
          denied || error instanceof ToolInputError || error instanceof ImageUploadValidationError;
        const message = expected
          ? (error as Error).message
          : "操作失敗，請稍後再試或改由管理員在後台處理";
        if (!expected) console.error(`[mcp] tool ${tool} failed`, error);
        await writeMcpAuditLog({
          context,
          tool,
          args,
          outcome: denied ? "denied" : "error",
          message: error instanceof Error ? error.message : String(error),
        });
        return errorResult(message);
      }
    };
  }

  /* ─── 通用 ─── */

  server.registerTool(
    "whoami",
    {
      title: "查詢金鑰資訊",
      description: "回傳這把 MCP 金鑰的名稱、擁有者與權限範圍。",
      annotations: { readOnlyHint: true },
    },
    run("whoami", async () => ({
      data: {
        token_name: context.tokenName,
        owner_email: context.ownerEmail,
        scopes: scopes.map((scope) => ({
          scope,
          label: MCP_SCOPE_DESCRIPTIONS[scope].label,
          description: MCP_SCOPE_DESCRIPTIONS[scope].description,
        })),
      },
    })),
  );

  /* ─── 讀取 ─── */

  if (can("read")) {
    server.registerTool(
      "list_posts",
      {
        title: "列出文章",
        description: "列出最新消息與活動回顧（含草稿），內文只回傳摘要。",
        inputSchema: {
          status: z.enum(["draft", "published"]).optional(),
          category: z.enum(["news", "activity_review"]).optional(),
          limit: z.number().int().min(1).max(50).default(20),
          offset: z.number().int().min(0).max(1000).default(0),
        },
        annotations: { readOnlyHint: true },
      },
      run("list_posts", async (args: { status?: string; category?: string; limit: number; offset: number }) => {
        const { posts, total } = await getAllPosts(args);
        return {
          data: {
            total,
            posts: posts.map((p) => ({
              id: p.id,
              title: p.title,
              slug: p.slug,
              category: p.category,
              status: p.status,
              tags: p.tags,
              published_at: p.published_at,
              updated_at: p.updated_at,
              excerpt: excerpt(p.content_markdown),
            })),
          },
        };
      }),
    );

    server.registerTool(
      "get_post",
      {
        title: "讀取文章",
        description: "讀取單篇文章的完整內容。",
        inputSchema: { post_id: idSchema },
        annotations: { readOnlyHint: true },
      },
      run("get_post", async ({ post_id }: { post_id: string }) => {
        const post = await getPostById(post_id);
        if (!post) throw new ToolInputError("找不到這篇文章");
        const authors = post.author_uid ? await getUsersByIds([post.author_uid]) : [];
        return {
          data: { ...post, author_display_name: authors[0]?.display_name },
          targetId: post_id,
        };
      }),
    );

    server.registerTool(
      "list_forms",
      {
        title: "列出表單",
        description: "列出所有表單（含草稿），不含欄位細節。",
        inputSchema: {
          status: z.enum(["draft", "open", "closed"]).optional(),
        },
        annotations: { readOnlyHint: true },
      },
      run("list_forms", async ({ status }: { status?: string }) => {
        const forms = await getAllForms({ status });
        return {
          data: forms.map((f) => ({
            id: f.id,
            title: f.title,
            form_type: f.form_type,
            status: f.status,
            closes_at: f.closes_at ?? null,
            field_count: Array.isArray(f.fields) ? f.fields.length : 0,
            deposit_required: f.deposit_policy?.required ?? false,
          })),
        };
      }),
    );

    server.registerTool(
      "get_form",
      {
        title: "讀取表單",
        description: "讀取單一表單的完整設定與欄位。",
        inputSchema: { form_id: idSchema },
        annotations: { readOnlyHint: true },
      },
      run("get_form", async ({ form_id }: { form_id: string }) => {
        const form = await getForm(form_id);
        if (!form) throw new ToolInputError("找不到這份表單");
        return { data: form, targetId: form_id };
      }),
    );

    server.registerTool(
      "list_form_templates",
      {
        title: "列出表單模板",
        description: "列出可用的表單模板，可搭配 create_form_draft 的 template_key 使用。",
        annotations: { readOnlyHint: true },
      },
      run("list_form_templates", async () => ({
        data: FORM_TEMPLATES.map((t) => ({
          key: t.key,
          label: t.label,
          description: t.description,
          form_type: t.form_type,
          deposit_required: t.deposit_required,
          deposit_amount: t.deposit_amount ?? null,
          fields: t.fields.map((f) => ({ id: f.id, type: f.type, label: f.label, required: f.required })),
        })),
      })),
    );

    server.registerTool(
      "list_site_content",
      {
        title: "列出網站頁面",
        description: "列出可編輯的網站頁面（關於我們、法規等），只回傳摘要。",
        annotations: { readOnlyHint: true },
      },
      run("list_site_content", async () => {
        const pages = await getAllSiteContent();
        const existing = new Set(pages.map((p) => p.id));
        return {
          data: [
            ...pages.map((p) => ({
              page_id: p.id,
              title: p.title,
              updated_at: p.updated_at,
              length: typeof p.content_markdown === "string" ? p.content_markdown.length : 0,
            })),
            // 法規頁面即使尚未建立文件也可以編輯（與後台一致）
            ...CHARTER_DOCUMENTS.filter((doc) => !existing.has(doc.slug)).map((doc) => ({
              page_id: doc.slug,
              title: doc.title,
              updated_at: null,
              length: 0,
              not_created_yet: true,
            })),
          ],
        };
      }),
    );

    server.registerTool(
      "get_site_content",
      {
        title: "讀取網站頁面",
        description: "讀取單一網站頁面的完整 Markdown 內容。",
        inputSchema: { page_id: idSchema },
        annotations: { readOnlyHint: true },
      },
      run("get_site_content", async ({ page_id }: { page_id: string }) => {
        const doc = await getAdminDb().collection("site_content").doc(page_id).get();
        if (!doc.exists) throw new ToolInputError("找不到這個頁面");
        return { data: { page_id: doc.id, ...doc.data() }, targetId: page_id };
      }),
    );

    server.registerTool(
      "list_clubs",
      {
        title: "列出社團",
        description: "列出社團名稱與類別（不含聯絡資料），可用於表單或文章引用社團。",
        inputSchema: {
          category: z.string().max(40).optional(),
          active_only: z.boolean().default(true),
        },
        annotations: { readOnlyHint: true },
      },
      run("list_clubs", async ({ category, active_only }: { category?: string; active_only: boolean }) => {
        const clubs = await getAllClubs({ category, isActive: active_only ? true : undefined });
        return {
          data: clubs.map((c) => ({
            id: c.id,
            name: c.name,
            short_name: c.short_name ?? null,
            category: c.category,
            is_active: c.is_active,
          })),
        };
      }),
    );
  }

  if (can("responses:read")) {
    server.registerTool(
      "list_form_responses",
      {
        title: "讀取表單回覆",
        description: "讀取某份表單的回覆（可能含個資，僅在需要統計或核對時使用）。",
        inputSchema: {
          form_id: idSchema,
          limit: z.number().int().min(1).max(500).default(100),
        },
        annotations: { readOnlyHint: true },
      },
      run("list_form_responses", async ({ form_id, limit }: { form_id: string; limit: number }) => {
        const form = await getForm(form_id);
        if (!form) throw new ToolInputError("找不到這份表單");
        const [responses, clubs] = await Promise.all([
          getFormResponses(form_id, { limit }),
          getAllClubs(),
        ]);
        const clubNameById = new Map(clubs.map((c) => [c.id, c.name]));
        return {
          data: {
            form_title: form.title,
            count: responses.length,
            responses: responses.map((r) => ({
              id: r.id,
              club_name: resolveClubDisplayName(r, (id) => clubNameById.get(id)) ?? null,
              submitted_at: r.submitted_at,
              answers: r.answers,
            })),
          },
          targetId: form_id,
        };
      }),
    );
  }

  /* ─── 文章 ─── */

  if (can("posts:write")) {
    server.registerTool(
      "create_post_draft",
      {
        title: "建立文章草稿",
        description: "建立一篇草稿文章。草稿不會出現在公開網站，需要管理員在後台確認後發布。",
        inputSchema: createPostInput,
      },
      run("create_post_draft", async (args: {
        title: string;
        slug: string;
        category: Post["category"];
        content_markdown: string;
        tags: string[];
        cover_image_url?: string | null;
      }) => {
        await assertSlugAvailable(args.slug);
        const id = await createPost({
          title: args.title,
          slug: args.slug,
          category: args.category,
          content_markdown: args.content_markdown,
          tags: args.tags,
          status: "draft",
          // 與後台一致：沒有封面時存 null
          cover_image_url: (args.cover_image_url ?? null) as unknown as string,
          author_uid: context.ownerUid,
        });
        revalidatePostPaths(undefined, { slug: args.slug, category: args.category });
        return {
          data: { id, status: "draft", admin_url: `/admin/posts` },
          targetId: id,
        };
      }),
    );
  }

  if (can("posts:write") || can("posts:publish")) {
    server.registerTool(
      "update_post",
      {
        title: "修改文章",
        description:
          "修改文章內容（不含狀態）。草稿需要 posts:write；已發布的文章需要 posts:publish，修改會立即公開。",
        inputSchema: updatePostInput,
      },
      run("update_post", async (args: {
        post_id: string;
        title?: string;
        slug?: string;
        category?: Post["category"];
        content_markdown?: string;
        tags?: string[];
        cover_image_url?: string | null;
      }) => {
        const { post_id, ...changes } = args;
        const previous = await getPostById(post_id);
        if (!previous) throw new ToolInputError("找不到這篇文章");
        enforce(canEditPost(scopes, previous.status));

        const update = stripUndefined({ ...changes }) as Partial<Post>;
        if (Object.keys(update).length === 0) throw new ToolInputError("沒有要修改的欄位");
        if (update.slug && update.slug !== previous.slug) {
          await assertSlugAvailable(update.slug, post_id);
        }

        await writeIfStatusUnchanged("posts", post_id, previous.status, (tx, ref) =>
          tx.update(ref, { ...update, updated_at: FieldValue.serverTimestamp() }),
        );
        revalidatePostPaths(previous, {
          slug: update.slug ?? previous.slug,
          category: update.category ?? previous.category,
        });
        return { data: { id: post_id, updated: Object.keys(update) }, targetId: post_id };
      }),
    );
  }

  if (can("posts:publish")) {
    const setPostStatus = (tool: string, status: Post["status"]) =>
      run(tool, async ({ post_id }: { post_id: string }) => {
        enforce(canChangePostVisibility(scopes));
        const previous = await getPostById(post_id);
        if (!previous) throw new ToolInputError("找不到這篇文章");
        if (previous.status !== status) {
          await updatePost(post_id, { status });
          revalidatePostPaths(previous, previous);
        }
        return { data: { id: post_id, status }, targetId: post_id };
      });

    server.registerTool(
      "publish_post",
      {
        title: "發布文章",
        description: "把文章設為已發布，立即出現在公開網站。只在使用者明確要求時使用。",
        inputSchema: { post_id: idSchema },
        annotations: { destructiveHint: false, idempotentHint: true },
      },
      setPostStatus("publish_post", "published"),
    );

    server.registerTool(
      "unpublish_post",
      {
        title: "下架文章",
        description: "把已發布的文章退回草稿，從公開網站移除。",
        inputSchema: { post_id: idSchema },
        annotations: { idempotentHint: true },
      },
      setPostStatus("unpublish_post", "draft"),
    );
  }

  if (can("delete")) {
    server.registerTool(
      "delete_post",
      {
        title: "刪除草稿文章",
        description: "永久刪除一篇草稿文章。需要再次提供 slug 作為確認；已發布的文章不能刪除。",
        inputSchema: {
          post_id: idSchema,
          confirm_slug: slugSchema.describe("要刪除文章的 slug，必須與文章一致"),
        },
        annotations: { destructiveHint: true },
      },
      run("delete_post", async ({ post_id, confirm_slug }: { post_id: string; confirm_slug: string }) => {
        const previous = await getPostById(post_id);
        if (!previous) throw new ToolInputError("找不到這篇文章");
        enforce(canDeletePost(scopes, previous.status));
        if (previous.slug !== confirm_slug) throw new ToolInputError("confirm_slug 與文章不符，未刪除");
        await writeIfStatusUnchanged("posts", post_id, previous.status, (tx, ref) => tx.delete(ref));
        revalidatePostPaths(previous, undefined);
        return { data: { id: post_id, deleted: true }, targetId: post_id };
      }),
    );
  }

  /* ─── 表單 ─── */

  if (can("forms:write")) {
    server.registerTool(
      "create_form_draft",
      {
        title: "建立表單草稿",
        description:
          "建立一份草稿表單（不對外開放）。可指定 template_key 從模板建立，或直接給 fields。",
        inputSchema: createFormInput,
      },
      run("create_form_draft", async (args: {
        title: string;
        description: string;
        template_key?: string;
        form_type?: Form["form_type"];
        fields?: McpFormFieldInput[];
        deposit_policy?: Form["deposit_policy"];
        closes_at?: string;
      }) => {
        const template = args.template_key ? getFormTemplate(args.template_key) : undefined;
        if (args.template_key && !template) {
          throw new ToolInputError(`找不到模板「${args.template_key}」，請先呼叫 list_form_templates`);
        }
        const fields: object[] | undefined = args.fields ?? template?.fields;
        if (!fields || fields.length === 0) {
          throw new ToolInputError("請提供 fields，或指定 template_key");
        }

        const depositPolicy: Form["deposit_policy"] = args.deposit_policy ?? {
          required: template?.deposit_required ?? false,
          ...(template?.deposit_required && template.deposit_amount
            ? { amount: template.deposit_amount }
            : {}),
          binding_mode: template?.binding_mode ?? "linked_to_response",
        };

        const data = stripUndefined({
          title: args.title,
          description: args.description,
          form_type: (args.form_type ?? template?.form_type ?? "custom") as Form["form_type"],
          status: "draft" as const,
          settings: {},
          deposit_policy: depositPolicy,
          fields: withFieldOrder(fields),
          created_by: context.ownerUid,
          ...(args.closes_at ? { closes_at: args.closes_at } : {}),
        });
        const id = await createForm(data as unknown as Omit<Form, "id" | "created_at">);
        revalidateFormPaths(id);
        return { data: { id, status: "draft", admin_url: `/admin/forms/${id}` }, targetId: id };
      }),
    );
  }

  if (can("forms:write") || can("forms:publish")) {
    server.registerTool(
      "update_form",
      {
        title: "修改表單",
        description:
          "修改表單設定或欄位（不含狀態）。草稿需要 forms:write；已開放或截止的表單需要 forms:publish。給 fields 時會整份取代。",
        inputSchema: updateFormInput,
      },
      run("update_form", async (args: {
        form_id: string;
        title?: string;
        description?: string;
        form_type?: Form["form_type"];
        fields?: McpFormFieldInput[];
        deposit_policy?: Form["deposit_policy"];
        closes_at?: string | null;
      }) => {
        const { form_id, fields, closes_at, ...rest } = args;
        const previous = await getForm(form_id);
        if (!previous) throw new ToolInputError("找不到這份表單");
        enforce(canEditForm(scopes, previous.status));

        const update: Record<string, unknown> = stripUndefined({ ...rest });
        if (fields) update.fields = withFieldOrder(stripUndefined(fields));
        if (closes_at === null) update.closes_at = FieldValue.delete();
        else if (closes_at !== undefined) update.closes_at = closes_at;
        if (Object.keys(update).length === 0) throw new ToolInputError("沒有要修改的欄位");

        await writeIfStatusUnchanged("forms", form_id, previous.status, (tx, ref) => tx.update(ref, update));
        revalidateFormPaths(form_id);
        return { data: { id: form_id, updated: Object.keys(update) }, targetId: form_id };
      }),
    );
  }

  if (can("forms:publish")) {
    server.registerTool(
      "set_form_status",
      {
        title: "切換表單狀態",
        description:
          "把表單設為 open（開放填寫）、closed（截止）或 draft（退回草稿）。open 會立即對外公開，只在使用者明確要求時使用。",
        inputSchema: {
          form_id: idSchema,
          status: z.enum(["draft", "open", "closed"]),
        },
        annotations: { idempotentHint: true },
      },
      run("set_form_status", async ({ form_id, status }: { form_id: string; status: Form["status"] }) => {
        enforce(canChangeFormStatus(scopes));
        const previous = await getForm(form_id);
        if (!previous) throw new ToolInputError("找不到這份表單");
        if (previous.status !== status) {
          await updateForm(form_id, { status });
          revalidateFormPaths(form_id);
        }
        return { data: { id: form_id, status }, targetId: form_id };
      }),
    );
  }

  if (can("delete")) {
    server.registerTool(
      "delete_form",
      {
        title: "刪除草稿表單",
        description: "永久刪除一份沒有任何回覆的草稿表單。需要再次提供表單名稱作為確認。",
        inputSchema: {
          form_id: idSchema,
          confirm_title: z.string().min(1).max(200).describe("要刪除表單的名稱，必須與表單一致"),
        },
        annotations: { destructiveHint: true },
      },
      run("delete_form", async ({ form_id, confirm_title }: { form_id: string; confirm_title: string }) => {
        const previous = await getForm(form_id);
        if (!previous) throw new ToolInputError("找不到這份表單");
        const responses = await getFormResponses(form_id, { limit: 1 });
        enforce(canDeleteForm(scopes, previous.status, responses.length));
        if (previous.title.trim() !== confirm_title.trim()) {
          throw new ToolInputError("confirm_title 與表單名稱不符，未刪除");
        }
        await writeIfStatusUnchanged("forms", form_id, previous.status, (tx, ref) => tx.delete(ref));
        revalidateFormPaths(form_id);
        return { data: { id: form_id, deleted: true }, targetId: form_id };
      }),
    );
  }

  /* ─── 網站頁面 ─── */

  if (can("content:write")) {
    server.registerTool(
      "update_site_content",
      {
        title: "修改網站頁面",
        description:
          "修改 list_site_content 列出的網站頁面（關於我們、法規等）的標題或內容，儲存後立即公開。不能建立其他新頁面。只在使用者明確要求時使用。",
        inputSchema: {
          page_id: idSchema,
          title: z.string().trim().min(1).max(200).optional(),
          content_markdown: z.string().max(200_000).optional(),
        },
      },
      run("update_site_content", async (args: { page_id: string; title?: string; content_markdown?: string }) => {
        const { page_id, ...changes } = args;
        const existing = await getAdminDb().collection("site_content").doc(page_id).get();
        const isCharter = CHARTER_DOCUMENTS.some((doc) => doc.slug === page_id);
        if (!existing.exists && !isCharter) {
          throw new ToolInputError("找不到這個頁面；MCP 只能修改既有頁面，請先用 list_site_content 確認 page_id");
        }
        const data = stripUndefined(changes);
        if (Object.keys(data).length === 0) throw new ToolInputError("沒有要修改的欄位");
        await updateSiteContent(page_id, data, context.ownerUid);
        revalidateSiteContentPaths(page_id);
        return { data: { page_id, updated: Object.keys(data) }, targetId: page_id };
      }),
    );
  }

  /* ─── 圖片上傳 ─── */

  if (can("uploads:write")) {
    server.registerTool(
      "create_image_upload_url",
      {
        title: "取得圖片上傳網址",
        description:
          "取得 5 分鐘內有效的圖片上傳網址（PUT）。上傳時需帶回傳的 headers；完成後用 publicUrl 當作封面或內文圖片。限 webp/jpeg/png/gif，4MB 以內。",
        inputSchema: {
          file_name: z.string().max(120).default("image"),
          content_type: z.enum(["image/webp", "image/jpeg", "image/png", "image/gif"]),
          size: z.number().int().min(1).max(4 * 1024 * 1024).describe("檔案大小（bytes）"),
        },
      },
      run("create_image_upload_url", async (args: { file_name: string; content_type: string; size: number }) => {
        const presigned = await signAdminImageUpload({
          fileName: args.file_name,
          contentType: args.content_type,
          size: args.size,
        });
        return { data: presigned, targetId: presigned.key };
      }),
    );
  }

  return server;
}
