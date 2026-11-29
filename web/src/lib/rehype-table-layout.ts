import type { Element, ElementContent, Root, RootContent } from "hast";

/**
 * 欄位內最長儲存格的「視覺寬度」不超過此值時，整欄不換行。
 * 全形字（中日韓）算 2、半形字算 1，16 約等於 8 個中文字。
 * 這樣「性質」「社團」這類短欄位不會被長文字欄位擠成一字一行，
 * 長文字欄位（違規事實、決議）則照常換行吸收剩餘寬度。
 */
const NOWRAP_MAX_VISUAL_WIDTH = 16;

export const TABLE_WRAPPER_CLASS = "table-wrapper";
export const NOWRAP_CELL_CLASS = "cell-nowrap";

function isElement(node: RootContent | ElementContent | Root): node is Element {
  return node.type === "element";
}

function textOf(node: ElementContent): string {
  if (node.type === "text") return node.value;
  if (node.type === "element") return node.children.map(textOf).join("");
  return "";
}

function isWideCodePoint(codePoint: number): boolean {
  return (
    (codePoint >= 0x1100 && codePoint <= 0x115f) ||
    (codePoint >= 0x2e80 && codePoint <= 0xa4cf) ||
    (codePoint >= 0xac00 && codePoint <= 0xd7a3) ||
    (codePoint >= 0xf900 && codePoint <= 0xfaff) ||
    (codePoint >= 0xfe30 && codePoint <= 0xfe4f) ||
    (codePoint >= 0xff00 && codePoint <= 0xff60) ||
    (codePoint >= 0xffe0 && codePoint <= 0xffe6) ||
    (codePoint >= 0x20000 && codePoint <= 0x3fffd)
  );
}

export function visualWidth(text: string): number {
  let width = 0;
  for (const char of text.replace(/\s+/g, " ").trim()) {
    width += isWideCodePoint(char.codePointAt(0) ?? 0) ? 2 : 1;
  }
  return width;
}

function collectRows(table: Element): Element[] {
  const rows: Element[] = [];
  for (const child of table.children) {
    if (!isElement(child)) continue;
    if (child.tagName === "tr") {
      rows.push(child);
    } else if (["thead", "tbody", "tfoot"].includes(child.tagName)) {
      for (const row of child.children) {
        if (isElement(row) && row.tagName === "tr") rows.push(row);
      }
    }
  }
  return rows;
}

function cellsOf(row: Element): Element[] {
  return row.children.filter(
    (cell): cell is Element => isElement(cell) && (cell.tagName === "td" || cell.tagName === "th"),
  );
}

function addClass(element: Element, className: string) {
  const current = element.properties.className;
  const list = Array.isArray(current)
    ? current.map(String)
    : typeof current === "string"
      ? current.split(/\s+/).filter(Boolean)
      : [];
  if (!list.includes(className)) list.push(className);
  element.properties.className = list;
}

function markShortColumns(table: Element) {
  const rows = collectRows(table);
  const columnWidths: number[] = [];

  for (const row of rows) {
    cellsOf(row).forEach((cell, index) => {
      const width = visualWidth(cell.children.map(textOf).join(""));
      columnWidths[index] = Math.max(columnWidths[index] ?? 0, width);
    });
  }

  // 只有一欄或全部欄位都很短時不需要特別處理
  if (columnWidths.length <= 1) return;

  for (const row of rows) {
    cellsOf(row).forEach((cell, index) => {
      if ((columnWidths[index] ?? Infinity) <= NOWRAP_MAX_VISUAL_WIDTH) {
        addClass(cell, NOWRAP_CELL_CLASS);
      }
    });
  }
}

function transformChildren(parent: Root | Element) {
  parent.children = parent.children.map((child) => {
    if (!isElement(child)) return child;

    if (child.tagName === "table") {
      markShortColumns(child);
      const wrapper: Element = {
        type: "element",
        tagName: "div",
        properties: { className: [TABLE_WRAPPER_CLASS] },
        children: [child],
      };
      return wrapper;
    }

    transformChildren(child);
    return child;
  }) as typeof parent.children;
}

/**
 * Rehype plugin：把表格包進可橫向捲動的容器，並讓短欄位不換行。
 * 需放在 rehype-sanitize 之後，否則加上的 class 會被清掉。
 */
export function rehypeTableLayout() {
  return (tree: Root) => {
    transformChildren(tree);
  };
}
