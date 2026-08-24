"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const PersistentPriorityQueue = require("./module");

function setup() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "priority-queue-"));
  return { directory, file: path.join(directory, "queue.json"), cleanup: () => fs.rmSync(directory, { recursive: true, force: true }) };
}

test("extracts the lowest and highest priorities, retaining insertion order for ties", () => {
  const sandbox = setup();
  try {
    const queue = new PersistentPriorityQueue(sandbox.file);
    queue.insert(5, "later");
    queue.insert(1, "first");
    queue.insert(5, "same-priority");
    assert.equal(queue.peek().value, "first");
    assert.equal(queue.extract_min().value, "first");
    assert.equal(queue.extract_max().value, "later");
    assert.equal(queue.extract_max().value, "same-priority");
    assert.equal(queue.is_empty(), true);
  } finally { sandbox.cleanup(); }
});

test("updates and deletes items without allowing stale heap entries to escape", () => {
  const sandbox = setup();
  try {
    const queue = new PersistentPriorityQueue(sandbox.file);
    const a = queue.insert(9, "a");
    const b = queue.insert(4, "b");
    queue.update(a.id, { priority: 1, value: "updated-a" });
    queue.delete(b.id);
    assert.deepEqual(queue.peek(), { id: a.id, priority: 1, value: "updated-a", sequence: 1 });
    assert.equal(queue.extract_max().value, "updated-a");
    assert.equal(queue.is_empty(), true);
  } finally { sandbox.cleanup(); }
});

test("persists items and counters across a new queue instance", () => {
  const sandbox = setup();
  try {
    const first = new PersistentPriorityQueue(sandbox.file);
    const item = first.insert(2, { task: "Persist me" });
    const second = new PersistentPriorityQueue(sandbox.file);
    assert.equal(second.peek().id, item.id);
    assert.deepEqual(second.peek().value, { task: "Persist me" });
    assert.equal(second.insert(3, "new").id, "item-2");
  } finally { sandbox.cleanup(); }
});

test("persists every mutating operation", () => {
  const sandbox = setup();
  try {
    const queue = new PersistentPriorityQueue(sandbox.file);
    const first = queue.insert(2, "first");
    const second = queue.insert(9, "second");
    queue.update(first.id, { priority: 7, value: "updated" });
    queue.delete(second.id);

    const restarted = new PersistentPriorityQueue(sandbox.file);
    assert.deepEqual(restarted.peek(), { id: first.id, priority: 7, value: "updated", sequence: 1 });
    assert.equal(restarted.extract_min().value, "updated");
    assert.equal(new PersistentPriorityQueue(sandbox.file).is_empty(), true);
  } finally { sandbox.cleanup(); }
});

test("does not expose mutable references to stored values", () => {
  const sandbox = setup();
  try {
    const queue = new PersistentPriorityQueue(sandbox.file);
    const input = { tags: ["initial"] };
    const inserted = queue.insert(1, input);
    input.tags.push("outside-change");
    inserted.value.tags.push("returned-change");

    assert.deepEqual(queue.peek().value, { tags: ["initial"] });
  } finally { sandbox.cleanup(); }
});

test("validates empty queues, IDs, priorities, values, and updates", () => {
  const sandbox = setup();
  try {
    const queue = new PersistentPriorityQueue(sandbox.file);
    assert.throws(() => queue.peek(), /empty/i);
    assert.throws(() => queue.extract_min(), /empty/i);
    assert.throws(() => queue.extract_max(), /empty/i);
    assert.throws(() => queue.delete("item-99"), /No queue item/);
    assert.throws(() => queue.insert(Number.NaN, "bad"), /finite number/);
    assert.throws(() => queue.insert(1, undefined), /JSON-serializable/);
    assert.throws(() => queue.update("", { priority: 1 }), /non-empty string/);

    const item = queue.insert(1, "valid");
    assert.throws(() => queue.update(item.id, {}), /Provide a priority or value/);
    assert.throws(() => queue.update(item.id, { status: "invalid" }), /Only priority and value/);
    assert.throws(() => queue.update(item.id, { priority: Infinity }), /finite number/);
  } finally { sandbox.cleanup(); }
});

test("rejects malformed persisted data", () => {
  const sandbox = setup();
  try {
    fs.writeFileSync(sandbox.file, JSON.stringify({ schemaVersion: 1, items: [{ id: "item-1", priority: 1, value: "a", sequence: 1, version: 1 }, { id: "item-1", priority: 2, value: "b", sequence: 2, version: 1 }] }));
    assert.throws(() => new PersistentPriorityQueue(sandbox.file), /duplicate item IDs/);
  } finally { sandbox.cleanup(); }
});
