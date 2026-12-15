import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import test from "node:test";

/**
 * MCP 金鑰驗證與工具權限的整合測試，需要 Firestore 與 Auth emulator：
 *
 *   firebase emulators:exec --only firestore,auth "npx tsx --test tests/mcp-emulator.test.ts"
 *
 * 沒有 emulator 時自動略過。
 */
const hasEmulators = /^(localhost|127\.0\.0\.1):\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST ?? "")
  && /^(localhost|127\.0\.0\.1):\d+$/.test(process.env.FIREBASE_AUTH_EMULATOR_HOST ?? "");

test("MCP tokens and tool permissions against the emulators", { skip: !hasEmulators }, async (t) => {
  const { privateKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
    publicKeyEncoding: { type: "spki", format: "pem" },
  });
  const projectId = "ncku-ca-rulestest";
  process.env.GCLOUD_PROJECT = projectId;
  process.env.FIREBASE_ADMIN_SERVICE_ACCOUNT_BASE64 = Buffer.from(
    JSON.stringify({
      project_id: projectId,
      client_email: `test@${projectId}.iam.gserviceaccount.com`,
      private_key: privateKey,
    }),
  ).toString("base64");

  const [{ getAdminAuth, getAdminDb }, tokens, { buildMcpServer }, { Client }, { InMemoryTransport }] =
    await Promise.all([
      import("../src/lib/firebase-admin"),
      import("../src/lib/mcp/tokens"),
      import("../src/lib/mcp/server"),
      import("@modelcontextprotocol/sdk/client/index.js"),
      import("@modelcontextprotocol/sdk/inMemory.js"),
    ]);

  const auth = getAdminAuth();
  const db = getAdminDb();
  const uid = `admin-${randomUUID()}`;
  await auth.createUser({ uid, email: `${uid}@gs.ncku.edu.tw` });
  await auth.setCustomUserClaims(uid, { role: "admin" });
  await db.collection("users").doc(uid).set({ role: "admin", display_name: "測試管理員" });

  const { token, record } = await tokens.createMcpToken({
    name: "測試金鑰",
    ownerUid: uid,
    ownerEmail: `${uid}@gs.ncku.edu.tw`,
  });
  assert.deepEqual(record.scopes, ["read", "posts:write", "forms:write"]);
  const stored = await db.collection(tokens.MCP_TOKENS_COLLECTION).doc(record.id).get();
  assert.ok(!JSON.stringify(stored.data()).includes(token.slice(15)), "plaintext token must not be stored");

  await t.test("valid token authenticates and bad ones do not", async () => {
    const ok = await tokens.authenticateMcpRequest(`Bearer ${token}`);
    assert.equal(ok.ok, true);
    assert.equal(ok.ok && ok.context.ownerUid, uid);

    const wrong = await tokens.authenticateMcpRequest(`Bearer ${tokens.generateMcpToken()}`);
    assert.equal(wrong.ok, false);
    assert.equal(!wrong.ok && wrong.status, 401);

    const expired = await tokens.authenticateMcpRequest(
      `Bearer ${token}`,
      Date.now() + 31 * 24 * 60 * 60 * 1000,
    );
    assert.equal(!expired.ok && expired.error, "MCP 金鑰已過期");
  });

  await t.test("tools enforce draft-only writes", async () => {
    const auth = await tokens.authenticateMcpRequest(`Bearer ${token}`);
    assert.ok(auth.ok);
    const server = buildMcpServer(auth.context);
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "test", version: "1.0.0" });
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    const slug = `mcp-${Date.now()}`;
    const created = await client.callTool({
      name: "create_post_draft",
      arguments: { title: "MCP 測試", slug, category: "news", content_markdown: "內容" },
    });
    assert.ok(!created.isError, JSON.stringify(created.content));
    const { id } = JSON.parse((created.content as { text: string }[])[0].text);
    const post = await db.collection("posts").doc(id).get();
    assert.equal(post.data()?.status, "draft");
    assert.equal(post.data()?.author_uid, uid);

    const duplicate = await client.callTool({
      name: "create_post_draft",
      arguments: { title: "重複", slug, category: "news", content_markdown: "x" },
    });
    assert.equal(duplicate.isError, true);

    const edited = await client.callTool({
      name: "update_post",
      arguments: { post_id: id, title: "改過的標題" },
    });
    assert.ok(!edited.isError, JSON.stringify(edited.content));

    await db.collection("posts").doc(id).update({ status: "published" });
    const editLive = await client.callTool({
      name: "update_post",
      arguments: { post_id: id, title: "偷改已發布文章" },
    });
    assert.equal(editLive.isError, true);
    assert.equal((await db.collection("posts").doc(id).get()).data()?.title, "改過的標題");

    const form = await client.callTool({
      name: "create_form_draft",
      arguments: { title: "MCP 表單", template_key: "general_registration" },
    });
    assert.ok(!form.isError, JSON.stringify(form.content));
    const formId = JSON.parse((form.content as { text: string }[])[0].text).id;
    const formDoc = await db.collection("forms").doc(formId).get();
    assert.equal(formDoc.data()?.status, "draft");
    assert.ok((formDoc.data()?.fields as unknown[]).length > 0);

    const logs = await db.collection("mcp_audit_logs").where("token_id", "==", record.id).get();
    const outcomes = logs.docs.map((d) => `${d.data().tool}:${d.data().outcome}`);
    assert.ok(outcomes.includes("create_post_draft:ok"));
    assert.ok(outcomes.includes("update_post:denied"));
    assert.ok(!JSON.stringify(logs.docs.map((d) => d.data())).includes(token));

    await client.close();
    await server.close();
  });

  await t.test("demoting the owner or revoking the token cuts access", async () => {
    await db.collection("users").doc(uid).update({ role: "club_member" });
    const demoted = await tokens.authenticateMcpRequest(`Bearer ${token}`);
    assert.equal(!demoted.ok && demoted.status, 403);
    await db.collection("users").doc(uid).update({ role: "admin" });

    assert.equal(await tokens.revokeMcpToken(record.id), true);
    const revoked = await tokens.authenticateMcpRequest(`Bearer ${token}`);
    assert.equal(!revoked.ok && revoked.error, "MCP 金鑰已撤銷");
  });

  await t.test("rate limit kicks in", async () => {
    const { token: busy } = await tokens.createMcpToken({
      name: "頻率測試",
      ownerUid: uid,
      ownerEmail: "x@gs.ncku.edu.tw",
      scopes: ["read"],
    });
    const now = Date.now();
    let last: Awaited<ReturnType<typeof tokens.authenticateMcpRequest>> | null = null;
    for (let i = 0; i <= 60; i += 1) {
      last = await tokens.authenticateMcpRequest(`Bearer ${busy}`, now + i);
    }
    assert.equal(last && !last.ok && last.status, 429);
  });
});
