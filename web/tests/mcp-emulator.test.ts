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

  const [{ getAdminAuth, getAdminDb }, tokens, { buildMcpServer }, { Client }, { InMemoryTransport }, oauth] =
    await Promise.all([
      import("../src/lib/firebase-admin"),
      import("../src/lib/mcp/tokens"),
      import("../src/lib/mcp/server"),
      import("@modelcontextprotocol/sdk/client/index.js"),
      import("@modelcontextprotocol/sdk/inMemory.js"),
      import("../src/lib/mcp/oauth"),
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

  await t.test("OAuth: register, consent, PKCE exchange, refresh rotation, revocation", async () => {
    await db.collection("users").doc(uid).update({ role: "admin" });
    const resource = "https://ca.example/api/mcp";
    const client = await oauth.registerOAuthClient(
      oauth.parseClientRegistration({ client_name: "Claude Code", redirect_uris: ["http://localhost:4567/callback"] }),
    );

    const verifier = "v".repeat(64);
    const challenge = oauth.sha256Base64Url(verifier);
    const baseParams = {
      response_type: "code",
      client_id: client.client_id,
      redirect_uri: "http://localhost:4567/callback",
      code_challenge: challenge,
      code_challenge_method: "S256",
      state: "xyz",
      resource,
    };

    // 未知 client 與不符的 redirect_uri 不會被導回
    const unknown = await oauth.validateAuthorizeRequest({ ...baseParams, client_id: "nope" }, resource);
    assert.equal(!unknown.ok && unknown.kind, "fatal");
    const badRedirect = await oauth.validateAuthorizeRequest(
      { ...baseParams, redirect_uri: "https://evil.example/cb" },
      resource,
    );
    assert.equal(!badRedirect.ok && badRedirect.kind, "fatal");
    const noPkce = await oauth.validateAuthorizeRequest({ ...baseParams, code_challenge_method: "plain" }, resource);
    assert.equal(!noPkce.ok && noPkce.kind, "redirect");
    const wrongResource = await oauth.validateAuthorizeRequest(
      { ...baseParams, resource: "https://other.example/api/mcp" },
      resource,
    );
    assert.ok(!wrongResource.ok && wrongResource.kind === "redirect" && wrongResource.redirectTo.includes("invalid_target"));

    const valid = await oauth.validateAuthorizeRequest(baseParams, resource);
    assert.ok(valid.ok);
    assert.deepEqual(valid.request.scopes, ["read", "posts:write", "forms:write"]);

    const issueCode = () =>
      oauth.createAuthorizationCode({
        request: valid.request,
        scopes: ["read", "posts:write"],
        ownerUid: uid,
        ownerEmail: `${uid}@gs.ncku.edu.tw`,
      });

    // 錯的 verifier 不行，而且授權碼用過就作廢
    const code1 = await issueCode();
    await assert.rejects(
      oauth.exchangeAuthorizationCode({
        code: code1,
        clientId: client.client_id,
        redirectUri: baseParams.redirect_uri,
        codeVerifier: "w".repeat(64),
      }),
      /PKCE/,
    );
    await assert.rejects(
      oauth.exchangeAuthorizationCode({
        code: code1,
        clientId: client.client_id,
        redirectUri: baseParams.redirect_uri,
        codeVerifier: verifier,
      }),
      /invalid or already used/,
    );

    // 授權時帶了 redirect_uri，換 token 時就一定要帶
    const codeNoRedirect = await issueCode();
    await assert.rejects(
      oauth.exchangeAuthorizationCode({
        code: codeNoRedirect,
        clientId: client.client_id,
        redirectUri: undefined,
        codeVerifier: verifier,
      }),
      /redirect_uri/,
    );

    const code2 = await issueCode();
    const tokens1 = await oauth.exchangeAuthorizationCode({
      code: code2,
      clientId: client.client_id,
      redirectUri: baseParams.redirect_uri,
      codeVerifier: verifier,
      resource,
    });
    assert.equal(tokens1.scope, "read posts:write");
    assert.ok(tokens1.expires_in <= 3600);

    const authed = await tokens.authenticateMcpRequest(`Bearer ${tokens1.access_token}`);
    assert.ok(authed.ok);
    assert.equal(authed.context.kind, "oauth");
    assert.deepEqual(authed.context.scopes, ["read", "posts:write"]);
    assert.ok(authed.context.grantId);
    const grantId = authed.context.grantId!;

    // 換新：舊的存取 token 失效，新的可用
    const tokens2 = await oauth.refreshAccessToken({ refreshToken: tokens1.refresh_token, clientId: client.client_id });
    assert.equal((await tokens.authenticateMcpRequest(`Bearer ${tokens1.access_token}`)).ok, false);
    assert.equal((await tokens.authenticateMcpRequest(`Bearer ${tokens2.access_token}`)).ok, true);

    // 不能擴大權限
    await assert.rejects(
      oauth.refreshAccessToken({ refreshToken: tokens2.refresh_token, clientId: client.client_id, scope: "read delete" }),
      /exceeds/,
    );

    // 舊 refresh token 被重用 → 整個授權撤銷
    await assert.rejects(
      oauth.refreshAccessToken({ refreshToken: tokens1.refresh_token, clientId: client.client_id }),
      /already used/,
    );
    assert.equal((await tokens.authenticateMcpRequest(`Bearer ${tokens2.access_token}`)).ok, false);
    await assert.rejects(oauth.refreshAccessToken({ refreshToken: tokens2.refresh_token, clientId: client.client_id }));

    const grants = await oauth.listOAuthGrants();
    const listed = grants.find((g) => g.id === grantId);
    assert.ok(listed?.revoked_at);
    assert.equal(listed?.redirect_host, "localhost:4567");

    // 後台撤銷、降級都讓授權失效
    const code3 = await issueCode();
    const tokens3 = await oauth.exchangeAuthorizationCode({
      code: code3,
      clientId: client.client_id,
      redirectUri: baseParams.redirect_uri,
      codeVerifier: verifier,
    });
    const grant3 = (await tokens.authenticateMcpRequest(`Bearer ${tokens3.access_token}`)) as { ok: true; context: { grantId: string } };
    await db.collection("users").doc(uid).update({ role: "club_member" });
    await assert.rejects(
      oauth.refreshAccessToken({ refreshToken: tokens3.refresh_token, clientId: client.client_id }),
      /no longer an admin/,
    );
    assert.equal((await tokens.authenticateMcpRequest(`Bearer ${tokens3.access_token}`)).ok, false);
    await db.collection("users").doc(uid).update({ role: "admin" });
    assert.equal(await oauth.revokeOAuthGrant(grant3.context.grantId), true);
    assert.equal((await tokens.authenticateMcpRequest(`Bearer ${tokens3.access_token}`)).ok, false);

    // RFC 7009 撤銷 refresh token
    const code4 = await issueCode();
    const tokens4 = await oauth.exchangeAuthorizationCode({
      code: code4,
      clientId: client.client_id,
      redirectUri: baseParams.redirect_uri,
      codeVerifier: verifier,
    });
    await oauth.revokeOAuthToken(tokens4.refresh_token, "someone-else");
    assert.equal((await tokens.authenticateMcpRequest(`Bearer ${tokens4.access_token}`)).ok, true);
    await oauth.revokeOAuthToken(tokens4.refresh_token, client.client_id);
    assert.equal((await tokens.authenticateMcpRequest(`Bearer ${tokens4.access_token}`)).ok, false);
  });
});
