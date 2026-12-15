import assert from "node:assert/strict";
import test from "node:test";
import { z } from "zod";
import { consumeMcpRate, MCP_RATE_LIMIT_PER_WINDOW, MCP_RATE_WINDOW_MS } from "../src/lib/mcp/rate-limit";
import { DEFAULT_MCP_SCOPES, normalizeScopes } from "../src/lib/mcp/scopes";
import {
  canChangeFormStatus,
  canChangePostVisibility,
  canDeleteForm,
  canDeletePost,
  canEditForm,
  canEditPost,
} from "../src/lib/mcp/policy";
import {
  clampTtlDays,
  generateMcpToken,
  hashMcpToken,
  isWellFormedMcpToken,
  mcpTokenHint,
  parseBearerToken,
} from "../src/lib/mcp/tokens";
import { summarizeArgs } from "../src/lib/mcp/audit";
import { closesAtSchema, createFormInput, createPostInput, formFieldsSchema, stripUndefined } from "../src/lib/mcp/schemas";

test("generated tokens are well formed, unique and only stored as a hash", () => {
  const a = generateMcpToken();
  const b = generateMcpToken();
  assert.notEqual(a, b);
  assert.ok(isWellFormedMcpToken(a));
  assert.match(hashMcpToken(a), /^[a-f0-9]{64}$/);
  assert.notEqual(hashMcpToken(a), hashMcpToken(b));
  assert.ok(!mcpTokenHint(a).includes(a.slice(20)), "hint must not reveal the secret part");
});

test("bearer parsing rejects anything but a well formed MCP token", () => {
  const token = generateMcpToken();
  assert.equal(parseBearerToken(`Bearer ${token}`), token);
  assert.equal(parseBearerToken(`bearer ${token}`), token);
  assert.equal(parseBearerToken(token), null);
  assert.equal(parseBearerToken(`Basic ${token}`), null);
  assert.equal(parseBearerToken("Bearer nckuca_mcp_short"), null);
  assert.equal(parseBearerToken(`Bearer ${token} extra`), null);
  assert.equal(parseBearerToken(null), null);
});

test("token lifetime is clamped", () => {
  assert.equal(clampTtlDays(undefined), 30);
  assert.equal(clampTtlDays(0), 30);
  assert.equal(clampTtlDays(7), 7);
  assert.equal(clampTtlDays(365), 90);
  assert.equal(clampTtlDays("abc"), 30);
});

test("scopes are filtered and defaults never touch the public site", () => {
  assert.deepEqual(normalizeScopes(["read", "admin", "read", "delete", 1]), ["read", "delete"]);
  assert.deepEqual(normalizeScopes("read"), []);
  for (const risky of ["posts:publish", "forms:publish", "content:write", "delete", "responses:read"]) {
    assert.ok(!DEFAULT_MCP_SCOPES.includes(risky as never), `${risky} must be opt-in`);
  }
});

test("rate limit allows a burst then blocks until the window ends", () => {
  const start = 1_000_000;
  let state = null as ReturnType<typeof consumeMcpRate>["next"] | null;
  for (let i = 0; i < MCP_RATE_LIMIT_PER_WINDOW; i += 1) {
    const decision = consumeMcpRate(state, start + i);
    assert.equal(decision.allowed, true);
    state = decision.next;
  }
  const blocked = consumeMcpRate(state, start + 30_000);
  assert.equal(blocked.allowed, false);
  assert.equal(!blocked.allowed && blocked.retryAfterSec, 30);

  const reset = consumeMcpRate(state, start + MCP_RATE_WINDOW_MS);
  assert.equal(reset.allowed, true);
  assert.equal(reset.next.count, 1);
});

test("write scopes only touch drafts; live content needs publish scopes", () => {
  const writer = ["read", "posts:write", "forms:write"];
  const publisher = [...writer, "posts:publish", "forms:publish"];

  assert.equal(canEditPost(writer, "draft").allowed, true);
  assert.equal(canEditPost(writer, "published").allowed, false);
  assert.equal(canEditPost(publisher, "published").allowed, true);
  assert.equal(canChangePostVisibility(writer).allowed, false);
  assert.equal(canChangePostVisibility(publisher).allowed, true);

  assert.equal(canEditForm(writer, "draft").allowed, true);
  assert.equal(canEditForm(writer, "open").allowed, false);
  assert.equal(canEditForm(writer, "closed").allowed, false);
  assert.equal(canEditForm(publisher, "open").allowed, true);
  assert.equal(canChangeFormStatus(writer).allowed, false);
});

test("delete is opt-in and limited to drafts without responses", () => {
  const withDelete = ["read", "delete"];
  assert.equal(canDeletePost(["read", "posts:write"], "draft").allowed, false);
  assert.equal(canDeletePost(withDelete, "draft").allowed, true);
  assert.equal(canDeletePost(withDelete, "published").allowed, false);

  assert.equal(canDeleteForm(withDelete, "draft", 0).allowed, true);
  assert.equal(canDeleteForm(withDelete, "draft", 1).allowed, false);
  assert.equal(canDeleteForm(withDelete, "open", 0).allowed, false);
  assert.equal(canDeleteForm(["forms:write"], "draft", 0).allowed, false);
});

test("post input validation rejects bad slugs and non-https covers", () => {
  const schema = z.object(createPostInput);
  const ok = schema.safeParse({
    title: "寒假場協說明",
    slug: "2026-winter",
    category: "news",
    content_markdown: "# 內容",
  });
  assert.equal(ok.success, true);
  assert.deepEqual(ok.success && ok.data.tags, []);

  assert.equal(schema.safeParse({ ...ok.data, slug: "有中文" }).success, false);
  assert.equal(schema.safeParse({ ...ok.data, slug: "../x" }).success, false);
  assert.equal(schema.safeParse({ ...ok.data, cover_image_url: "http://x.test/a.png" }).success, false);
  assert.equal(schema.safeParse({ ...ok.data, category: "other" }).success, false);
});

test("form field validation catches duplicates, missing options and dangling depends_on", () => {
  assert.equal(
    formFieldsSchema.safeParse([
      { id: "name", type: "text", label: "姓名" },
      { id: "size", type: "select", label: "尺寸", options: ["S", "M"] },
    ]).success,
    true,
  );
  assert.equal(
    formFieldsSchema.safeParse([
      { id: "a", type: "text", label: "A" },
      { id: "a", type: "text", label: "B" },
    ]).success,
    false,
  );
  assert.equal(formFieldsSchema.safeParse([{ id: "pick", type: "radio", label: "選一個" }]).success, false);
  assert.equal(
    formFieldsSchema.safeParse([
      {
        id: "note",
        type: "text",
        label: "備註",
        depends_on: { field_id: "missing", operator: "equals", value: "x", action: "show" },
      },
    ]).success,
    false,
  );
  assert.equal(
    formFieldsSchema.safeParse([{ id: "x", type: "text", label: "X", validation: { pattern: "(" } }]).success,
    false,
  );

  const form = z.object(createFormInput).safeParse({ title: "測試", template_key: "general_registration" });
  assert.equal(form.success, true);
});

test("closes_at must carry a timezone", () => {
  assert.equal(closesAtSchema.safeParse("2026-12-20T23:59:00+08:00").success, true);
  assert.equal(closesAtSchema.safeParse("2026-12-20T15:59:00Z").success, true);
  assert.equal(closesAtSchema.safeParse("2026-12-20T23:59").success, false);
});

test("stripUndefined removes undefined keys deeply for Firestore writes", () => {
  assert.deepEqual(stripUndefined({ a: 1, b: undefined, c: { d: undefined, e: null }, f: [{ g: undefined }] }), {
    a: 1,
    c: { e: null },
    f: [{}],
  });
});

test("audit summaries truncate long content", () => {
  const summary = summarizeArgs({
    post_id: "abc",
    content_markdown: "字".repeat(5000),
    tags: Array.from({ length: 30 }, (_, i) => `t${i}`),
  }) as Record<string, unknown>;
  assert.equal(summary.post_id, "abc");
  assert.match(String(summary.content_markdown), /共 5000 字/);
  assert.equal((summary.tags as unknown[]).length, 21);
});

test("MCP server only lists the tools the token's scopes allow", async (t) => {
  const { buildMcpServer } = await import("../src/lib/mcp/server");
  const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
  const { InMemoryTransport } = await import("@modelcontextprotocol/sdk/inMemory.js");

  async function listTools(scopes: string[]) {
    const server = buildMcpServer({
      kind: "key",
      grantId: null,
      tokenId: "t",
      tokenName: "test",
      tokenHint: "nckuca_mcp_xxxx…",
      ownerUid: "uid",
      ownerEmail: "admin@example.com",
      scopes: normalizeScopes(scopes),
    });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "test", version: "1.0.0" });
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    const { tools } = await client.listTools();
    await client.close();
    await server.close();
    return tools.map((tool) => tool.name).sort();
  }

  t.mock.method(console, "error", () => {});

  const readOnly = await listTools(["read"]);
  assert.ok(readOnly.includes("whoami"));
  assert.ok(readOnly.includes("list_posts"));
  assert.ok(!readOnly.some((name) => /create|update|publish|delete|status|upload|responses/.test(name)));

  const defaults = await listTools(DEFAULT_MCP_SCOPES);
  assert.ok(defaults.includes("create_post_draft"));
  assert.ok(defaults.includes("create_form_draft"));
  assert.ok(defaults.includes("update_post"));
  assert.ok(!defaults.includes("publish_post"));
  assert.ok(!defaults.includes("set_form_status"));
  assert.ok(!defaults.includes("update_site_content"));
  assert.ok(!defaults.includes("delete_post"));
  assert.ok(!defaults.includes("list_form_responses"));

  const all = await listTools([
    "read",
    "responses:read",
    "posts:write",
    "posts:publish",
    "forms:write",
    "forms:publish",
    "content:write",
    "uploads:write",
    "delete",
  ]);
  for (const name of [
    "publish_post",
    "unpublish_post",
    "delete_post",
    "set_form_status",
    "delete_form",
    "update_site_content",
    "create_image_upload_url",
    "list_form_responses",
  ]) {
    assert.ok(all.includes(name), `${name} should be listed with every scope`);
  }
});
