import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import {
  OAuthError,
  appendQuery,
  authorizationServerMetadata,
  parseClientRegistration,
  parseRefreshToken,
  parseScopeParam,
  protectedResourceMetadata,
  redirectUriMatches,
  validateRedirectUri,
  verifyPkce,
} from "../src/lib/mcp/oauth";
import { DEFAULT_MCP_SCOPES } from "../src/lib/mcp/scopes";
import {
  generateMcpToken,
  generateOAuthAccessToken,
  mcpTokenHint,
  parseBearerToken,
} from "../src/lib/mcp/tokens";

test("redirect URIs: https, loopback http and app schemes only", () => {
  assert.equal(validateRedirectUri("https://claude.ai/api/mcp/auth_callback"), null);
  assert.equal(validateRedirectUri("http://localhost:33418/callback"), null);
  assert.equal(validateRedirectUri("http://127.0.0.1:5000/cb"), null);
  assert.equal(validateRedirectUri("cursor://anysphere.cursor-retrieval/oauth/callback"), null);
  assert.notEqual(validateRedirectUri("http://evil.example/cb"), null);
  assert.notEqual(validateRedirectUri("javascript:alert(1)"), null);
  assert.notEqual(validateRedirectUri("data:text/html,hi"), null);
  assert.notEqual(validateRedirectUri("https://a.example/cb#frag"), null);
  assert.notEqual(validateRedirectUri("https://user:pw@a.example/cb"), null);
  assert.notEqual(validateRedirectUri("not a url"), null);
  assert.notEqual(validateRedirectUri(42), null);
  // 會啟動系統程式的 scheme
  assert.notEqual(validateRedirectUri("ms-msdt:/id PCWDiagnostic"), null);
  assert.notEqual(validateRedirectUri("search-ms:query=x"), null);
  assert.notEqual(validateRedirectUri("ms-officecmd:abc"), null);
  assert.notEqual(validateRedirectUri("smb://host/share"), null);
});

test("redirect URI matching is exact, except loopback ports", () => {
  const registered = ["https://claude.ai/cb", "http://localhost:1234/callback"];
  assert.equal(redirectUriMatches(registered, "https://claude.ai/cb"), true);
  assert.equal(redirectUriMatches(registered, "https://claude.ai/cb/"), false);
  assert.equal(redirectUriMatches(registered, "https://claude.ai/cb?x=1"), false);
  assert.equal(redirectUriMatches(registered, "http://localhost:9999/callback"), true);
  assert.equal(redirectUriMatches(registered, "http://localhost:9999/other"), false);
  assert.equal(redirectUriMatches(registered, "http://127.0.0.1:1234/callback"), false);
});

test("scope parameter falls back to read + drafts", () => {
  assert.deepEqual(parseScopeParam(undefined), DEFAULT_MCP_SCOPES);
  assert.deepEqual(parseScopeParam("bogus admin"), DEFAULT_MCP_SCOPES);
  assert.deepEqual(parseScopeParam("read posts:publish read"), ["read", "posts:publish"]);
});

test("PKCE S256 verification", () => {
  const verifier = "a".repeat(50);
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  assert.equal(verifyPkce(verifier, challenge), true);
  assert.equal(verifyPkce("b".repeat(50), challenge), false);
  assert.equal(verifyPkce("short", challenge), false);
});

test("client registration validation", () => {
  const ok = parseClientRegistration({
    client_name: "Claude Code\u0000",
    redirect_uris: ["http://localhost:1/cb", "http://localhost:1/cb"],
    token_endpoint_auth_method: "client_secret_post",
  });
  assert.equal(ok.client_name, "Claude Code");
  assert.deepEqual(ok.redirect_uris, ["http://localhost:1/cb"]);

  assert.throws(() => parseClientRegistration({ redirect_uris: [] }), OAuthError);
  assert.throws(() => parseClientRegistration({ redirect_uris: ["http://evil.example/cb"] }), OAuthError);
  assert.throws(
    () => parseClientRegistration({ redirect_uris: ["https://a.example/cb"], grant_types: ["client_credentials"] }),
    OAuthError,
  );
  assert.throws(() => parseClientRegistration(null), OAuthError);
  const spoofed = parseClientRegistration({
    client_name: "Claude\u202e edoC\u200b",
    redirect_uris: ["http://localhost:1/cb"],
  });
  assert.equal(spoofed.client_name, "Claude edoC");
});

test("token formats stay distinct", () => {
  const key = generateMcpToken();
  const access = generateOAuthAccessToken();
  assert.equal(parseBearerToken(`Bearer ${key}`), key);
  assert.equal(parseBearerToken(`Bearer ${access}`), access);
  assert.equal(parseBearerToken("Bearer nckuca_mcpr_abc"), null);
  assert.ok(mcpTokenHint(access).startsWith("nckuca_mcpa_"));
  assert.equal(parseRefreshToken("nckuca_mcpr_ABCDEFGHIJKLMNOPQRST_" + "x".repeat(43))?.grantId, "ABCDEFGHIJKLMNOPQRST");
  assert.equal(parseRefreshToken(access), null);
});

test("metadata points at this origin", () => {
  const prm = protectedResourceMetadata("https://ca.example");
  assert.equal(prm.resource, "https://ca.example/api/mcp");
  assert.deepEqual(prm.authorization_servers, ["https://ca.example"]);
  const asm = authorizationServerMetadata("https://ca.example");
  assert.equal(asm.issuer, "https://ca.example");
  assert.deepEqual(asm.code_challenge_methods_supported, ["S256"]);
  assert.deepEqual(asm.token_endpoint_auth_methods_supported, ["none"]);
  assert.equal(asm.authorization_response_iss_parameter_supported, true);
});

test("appendQuery keeps existing query and skips undefined", () => {
  assert.equal(
    appendQuery("http://localhost:1/cb?a=1", { code: "x", state: undefined }),
    "http://localhost:1/cb?a=1&code=x",
  );
});
