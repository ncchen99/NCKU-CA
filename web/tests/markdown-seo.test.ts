import assert from "node:assert/strict";
import test from "node:test";
import { renderMarkdownToHtml } from "../src/lib/render-markdown";
import { visualWidth } from "../src/lib/rehype-table-layout";
import { getSiteUrl, markdownToDescription } from "../src/lib/seo";

const VIOLATION_TABLE = `| 社團 | 性質 | 違規事實 | 決議 |
| --- | --- | --- | --- |
| 證券投資研習社 | 綜合性 | 遲繳社團博覽會保證金，且未參加勞動服務 | 決議應扣除保證金全額二分之一。 |
| 遙控模型社 | 學藝性 | 未繳交社團保證金、9月15日未進行擺攤、9月16日六點前未設攤完成 | 決議應扣除保證金全額三分之二。若未於決議公告三十日內繳交，禁止其參加未來二次社團博覽會。 |
`;

test("visualWidth counts CJK characters as double width", () => {
  assert.equal(visualWidth("性質"), 4);
  assert.equal(visualWidth("abc"), 3);
  assert.equal(visualWidth("115社博"), 7);
});

test("short table columns are marked nowrap, long columns are not", async () => {
  const html = await renderMarkdownToHtml(VIOLATION_TABLE);
  assert.match(html, /^<div class="table-wrapper"><table>/);
  assert.match(html, /<\/table><\/div>$/);
  assert.match(html, /<th class="cell-nowrap">社團<\/th>/);
  assert.match(html, /<th class="cell-nowrap">性質<\/th>/);
  assert.match(html, /<td class="cell-nowrap">綜合性<\/td>/);
  assert.match(html, /<th>違規事實<\/th>/);
  assert.match(html, /<th>決議<\/th>/);
});

test("markdown tables still render safely when nested in lists", async () => {
  const html = await renderMarkdownToHtml("- item\n\n<script>alert(1)</script>\n\n| a |\n| - |\n| b |\n");
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /<div class="table-wrapper"><table>/);
});

test("markdownToDescription strips markdown syntax and truncates", () => {
  const description = markdownToDescription(
    "## 標題\n\n**粗體**文字與[連結](https://example.com)。\n\n![圖](x.png)\n\n" + VIOLATION_TABLE,
  );
  assert.equal(description, "標題 粗體文字與連結。");
  const truncated = markdownToDescription("一二三四五六七八九十", 6);
  assert.equal(truncated, "一二三四五…");
  assert.doesNotMatch(description, /[#*|\]]/);
  assert.equal(markdownToDescription(VIOLATION_TABLE), "");
});

test("getSiteUrl ignores localhost on Vercel production", () => {
  const saved = { ...process.env };
  try {
    process.env.NEXT_PUBLIC_BASE_URL = "http://localhost:3000";
    process.env.VERCEL_ENV = "production";
    process.env.VERCEL_PROJECT_PRODUCTION_URL = "ncku-ca.vercel.app";
    assert.equal(getSiteUrl().origin, "https://ncku-ca.vercel.app");

    process.env.NEXT_PUBLIC_BASE_URL = "https://example.org";
    assert.equal(getSiteUrl().origin, "https://example.org");

    delete process.env.NEXT_PUBLIC_BASE_URL;
    delete process.env.VERCEL_ENV;
    assert.equal(getSiteUrl().origin, "http://localhost:3000");
  } finally {
    process.env = saved;
  }
});
