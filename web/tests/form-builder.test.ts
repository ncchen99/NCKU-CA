import assert from "node:assert/strict";
import test from "node:test";
import type { FormField } from "../src/types";
import {
  changeFieldType,
  createField,
  duplicateField,
  insertFieldAfter,
  moveField,
  removeField,
  replaceField,
} from "../src/lib/form-builder";

function field(id: string, order: number, overrides: Partial<FormField> = {}): FormField {
  return { id, type: "text", label: id, required: false, order, ...overrides };
}

const base = [field("a", 0), field("b", 1), field("c", 2)];

test("insertFieldAfter places the new field after the active one and reindexes", () => {
  const next = insertFieldAfter(base, field("new", 99), "a");
  assert.deepEqual(next.map((f) => [f.id, f.order]), [
    ["a", 0],
    ["new", 1],
    ["b", 2],
    ["c", 3],
  ]);
  const atEnd = insertFieldAfter(base, field("new", 99), null);
  assert.equal(atEnd.at(-1)?.id, "new");
  assert.equal(atEnd.at(-1)?.order, 3);
});

test("createField gives choice questions a first option and a unique id", () => {
  const f = createField(["field_radio_1"], "radio");
  assert.equal(f.id, "field_radio_2");
  assert.deepEqual(f.options, ["選項 1"]);
  assert.equal(createField([], "text").options, undefined);
});

test("duplicateField copies settings under a new id right below the source", () => {
  const src = [
    field("a", 0, {
      type: "radio",
      options: ["x", "y"],
      depends_on: { field_id: "b", operator: "equals", value: "1", action: "show" },
    }),
    field("b", 1),
  ];
  const { fields, newId } = duplicateField(src, "a");
  assert.equal(newId, "field_radio_1");
  assert.deepEqual(fields.map((f) => f.id), ["a", "field_radio_1", "b"]);
  const copy = fields[1];
  assert.deepEqual(copy.options, ["x", "y"]);
  assert.notEqual(copy.options, src[0].options);
  assert.deepEqual(copy.depends_on, src[0].depends_on);
});

test("removeField and moveField keep orders contiguous", () => {
  assert.deepEqual(removeField(base, "b").map((f) => [f.id, f.order]), [
    ["a", 0],
    ["c", 1],
  ]);
  assert.deepEqual(moveField(base, "c", -1).map((f) => f.id), ["a", "c", "b"]);
  assert.deepEqual(moveField(base, "a", -1).map((f) => f.id), ["a", "b", "c"]);
});

test("replaceField updates conditional references when an id is renamed", () => {
  const src = [
    field("club", 0),
    field("other", 1, {
      depends_on: { field_id: "club", operator: "equals", value: "none", action: "show" },
    }),
  ];
  const next = replaceField(src, "club", { ...src[0], id: "club_id" });
  assert.equal(next[0].id, "club_id");
  assert.equal(next[1].depends_on?.field_id, "club_id");
});

test("changeFieldType clears settings the new type cannot use", () => {
  const radio = changeFieldType(field("a", 0, { placeholder: "p" }), "radio");
  assert.deepEqual(radio.options, ["選項 1"]);
  const back = changeFieldType({ ...radio, options: ["x"] }, "text");
  assert.equal(back.options, undefined);
  const section = changeFieldType(
    field("a", 0, { required: true, placeholder: "p", default_from_user: "email" }),
    "section_header",
  );
  assert.equal(section.required, false);
  assert.equal(section.placeholder, undefined);
  assert.equal(section.default_from_user, undefined);
});
