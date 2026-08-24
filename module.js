"use strict";

const fs = require("node:fs");
const path = require("node:path");

class PriorityQueueError extends Error {
  constructor(message) {
    super(message);
    this.name = "PriorityQueueError";
  }
}

class EmptyQueueError extends PriorityQueueError {
  constructor() {
    super("The priority queue is empty.");
    this.name = "EmptyQueueError";
  }
}

class ItemNotFoundError extends PriorityQueueError {
  constructor(id) {
    super(`No queue item exists with id "${id}".`);
    this.name = "ItemNotFoundError";
  }
}

/** A minimal binary heap; the compare function defines which item is first. */
class BinaryHeap {
  #compare;
  #items = [];

  constructor(compare) {
    this.#compare = compare;
  }

  get size() {
    return this.#items.length;
  }

  peek() {
    return this.#items[0];
  }

  push(item) {
    this.#items.push(item);
    this.#bubbleUp(this.#items.length - 1);
  }

  pop() {
    if (this.#items.length === 0) return undefined;

    const first = this.#items[0];
    const last = this.#items.pop();
    if (this.#items.length > 0) {
      this.#items[0] = last;
      this.#bubbleDown(0);
    }
    return first;
  }

  #bubbleUp(index) {
    while (index > 0) {
      const parentIndex = Math.floor((index - 1) / 2);
      if (this.#compare(this.#items[index], this.#items[parentIndex]) >= 0) return;
      [this.#items[index], this.#items[parentIndex]] = [this.#items[parentIndex], this.#items[index]];
      index = parentIndex;
    }
  }

  #bubbleDown(index) {
    while (true) {
      const leftChildIndex = index * 2 + 1;
      const rightChildIndex = leftChildIndex + 1;
      let firstIndex = index;

      if (leftChildIndex < this.#items.length && this.#compare(this.#items[leftChildIndex], this.#items[firstIndex]) < 0) {
        firstIndex = leftChildIndex;
      }
      if (rightChildIndex < this.#items.length && this.#compare(this.#items[rightChildIndex], this.#items[firstIndex]) < 0) {
        firstIndex = rightChildIndex;
      }
      if (firstIndex === index) return;

      [this.#items[index], this.#items[firstIndex]] = [this.#items[firstIndex], this.#items[index]];
      index = firstIndex;
    }
  }
}

/**
 * PersistentPriorityQueue is a double-ended priority queue backed by a JSON file.
 *
 * Lower numeric priorities are considered smaller. For matching priorities, the
 * item inserted first is returned first. `peek()` returns the minimum item.
 */
class PersistentPriorityQueue {
  #storagePath;
  #items = new Map();
  #minHeap;
  #maxHeap;
  #nextId = 1;
  #nextSequence = 1;

  /**
   * @param {string} [storagePath] Path to the JSON data file.
   */
  constructor(storagePath = path.join(process.cwd(), "queue-data.json")) {
    if (typeof storagePath !== "string" || storagePath.trim() === "") {
      throw new PriorityQueueError("Storage path must be a non-empty string.");
    }

    this.#storagePath = path.resolve(storagePath);
    this.#minHeap = new BinaryHeap((a, b) => a.priority - b.priority || a.sequence - b.sequence);
    this.#maxHeap = new BinaryHeap((a, b) => b.priority - a.priority || a.sequence - b.sequence);
    this.#load();
  }

  /**
   * Adds a value to the queue and returns its generated identifier and data.
   * @param {number} priority Lower values are extracted first.
   * @param {*} value Any JSON-serializable value.
   * @returns {{id: string, priority: number, value: *, sequence: number}}
   */
  insert(priority, value) {
    this.#validatePriority(priority);
    const storedValue = this.#cloneJson(value);

    return this.#commit(() => {
      const item = {
        id: `item-${this.#nextId++}`,
        priority,
        value: storedValue,
        sequence: this.#nextSequence++,
        version: 1,
      };
      this.#items.set(item.id, item);
      this.#pushToHeaps(item);
      return this.#toPublicItem(item);
    });
  }

  /** Returns, without removing, the item with the smallest priority. */
  peek() {
    return this.#toPublicItem(this.#getCurrentRoot(this.#minHeap));
  }

  /** Removes and returns the item with the smallest priority. */
  extract_min() {
    return this.#extract(this.#minHeap);
  }

  /** Removes and returns the item with the largest priority. */
  extract_max() {
    return this.#extract(this.#maxHeap);
  }

  /**
   * Changes the priority and/or value of an existing item.
   * @param {string} id Item identifier returned from insert.
   * @param {{priority?: number, value?: *}} changes Fields to replace.
   */
  update(id, changes) {
    this.#validateId(id);
    this.#validateChanges(changes);
    const current = this.#getItemOrThrow(id);
    const hasPriority = Object.hasOwn(changes, "priority");
    const hasValue = Object.hasOwn(changes, "value");
    const priority = hasPriority ? changes.priority : current.priority;
    const value = hasValue ? this.#cloneJson(changes.value) : current.value;
    if (hasPriority) this.#validatePriority(priority);

    return this.#commit(() => {
      const updated = { ...current, priority, value, version: current.version + 1 };
      this.#items.set(id, updated);
      this.#pushToHeaps(updated);
      return this.#toPublicItem(updated);
    });
  }

  /** Removes and returns the item identified by id. */
  delete(id) {
    this.#validateId(id);
    const item = this.#getItemOrThrow(id);

    return this.#commit(() => {
      this.#items.delete(id);
      return this.#toPublicItem(item);
    });
  }

  /** Returns true when no active items are in the queue. */
  is_empty() {
    return this.#items.size === 0;
  }

  #extract(heap) {
    const item = this.#getCurrentRoot(heap);

    return this.#commit(() => {
      heap.pop();
      this.#items.delete(item.id);
      return this.#toPublicItem(item);
    });
  }

  /**
   * Applies an in-memory mutation, saves it, and restores the prior state if a
   * storage error occurs. Heaps are rebuilt during rollback to remain coherent.
   */
  #commit(mutation) {
    const previousItems = this.#items;
    const previousNextId = this.#nextId;
    const previousNextSequence = this.#nextSequence;
    this.#items = new Map(previousItems);

    try {
      const result = mutation();
      this.#persist();
      return result;
    } catch (error) {
      this.#items = previousItems;
      this.#nextId = previousNextId;
      this.#nextSequence = previousNextSequence;
      this.#rebuildHeaps();
      throw error;
    }
  }

  #getCurrentRoot(heap) {
    while (heap.size > 0 && !this.#isCurrent(heap.peek())) heap.pop();
    const snapshot = heap.peek();
    if (!snapshot) throw new EmptyQueueError();
    return this.#items.get(snapshot.id);
  }

  #isCurrent(snapshot) {
    const item = this.#items.get(snapshot.id);
    return Boolean(item && item.version === snapshot.version);
  }

  #pushToHeaps(item) {
    const snapshot = { id: item.id, priority: item.priority, sequence: item.sequence, version: item.version };
    this.#minHeap.push(snapshot);
    this.#maxHeap.push(snapshot);
  }

  #rebuildHeaps() {
    this.#minHeap = new BinaryHeap((a, b) => a.priority - b.priority || a.sequence - b.sequence);
    this.#maxHeap = new BinaryHeap((a, b) => b.priority - a.priority || a.sequence - b.sequence);
    for (const item of this.#items.values()) this.#pushToHeaps(item);
  }

  #load() {
    if (!fs.existsSync(this.#storagePath)) return;

    let state;
    try {
      state = JSON.parse(fs.readFileSync(this.#storagePath, "utf8"));
    } catch (error) {
      throw new PriorityQueueError(`Unable to read saved queue data: ${error.message}`);
    }

    if (!state || state.schemaVersion !== 1 || !Array.isArray(state.items)) {
      throw new PriorityQueueError("Saved queue data has an invalid format.");
    }

    let greatestId = 0;
    let greatestSequence = 0;
    const sequences = new Set();
    for (const item of state.items) {
      this.#validateStoredItem(item);
      if (this.#items.has(item.id)) throw new PriorityQueueError("Saved queue data contains duplicate item IDs.");
      if (sequences.has(item.sequence)) throw new PriorityQueueError("Saved queue data contains duplicate item sequences.");

      const loaded = {
        id: item.id,
        priority: item.priority,
        value: this.#cloneJson(item.value),
        sequence: item.sequence,
        version: item.version,
      };
      this.#items.set(loaded.id, loaded);
      sequences.add(loaded.sequence);
      this.#pushToHeaps(loaded);
      greatestId = Math.max(greatestId, Number(loaded.id.slice(5)) || 0);
      greatestSequence = Math.max(greatestSequence, loaded.sequence);
    }

    const savedNextId = Number.isInteger(state.nextId) && state.nextId > 0 ? state.nextId : 1;
    const savedNextSequence = Number.isInteger(state.nextSequence) && state.nextSequence > 0 ? state.nextSequence : 1;
    this.#nextId = Math.max(greatestId + 1, savedNextId);
    this.#nextSequence = Math.max(greatestSequence + 1, savedNextSequence);
  }

  #persist() {
    fs.mkdirSync(path.dirname(this.#storagePath), { recursive: true });
    const state = {
      schemaVersion: 1,
      nextId: this.#nextId,
      nextSequence: this.#nextSequence,
      items: [...this.#items.values()],
    };
    const temporaryPath = `${this.#storagePath}.${process.pid}.tmp`;

    try {
      fs.writeFileSync(temporaryPath, JSON.stringify(state, null, 2), "utf8");
      fs.renameSync(temporaryPath, this.#storagePath);
    } catch (error) {
      try {
        if (fs.existsSync(temporaryPath)) fs.unlinkSync(temporaryPath);
      } catch {
        // Preserve the original storage error; cleanup is best-effort only.
      }
      throw new PriorityQueueError(`Unable to save queue data: ${error.message}`);
    }
  }

  #getItemOrThrow(id) {
    const item = this.#items.get(id);
    if (!item) throw new ItemNotFoundError(id);
    return item;
  }

  #validatePriority(priority) {
    if (typeof priority !== "number" || !Number.isFinite(priority)) {
      throw new PriorityQueueError("Priority must be a finite number.");
    }
  }

  #validateId(id) {
    if (typeof id !== "string" || id.trim() === "") {
      throw new PriorityQueueError("Item ID must be a non-empty string.");
    }
  }

  #validateChanges(changes) {
    if (!changes || typeof changes !== "object" || Array.isArray(changes)) {
      throw new PriorityQueueError("Update changes must be an object.");
    }
    const keys = Object.keys(changes);
    if (keys.length === 0) throw new PriorityQueueError("Provide a priority or value to update.");
    if (keys.some((key) => key !== "priority" && key !== "value")) {
      throw new PriorityQueueError("Only priority and value can be updated.");
    }
  }

  #validateStoredItem(item) {
    if (!item || typeof item.id !== "string" || !/^item-[1-9]\d*$/.test(item.id)) {
      throw new PriorityQueueError("Saved queue data contains an invalid item ID.");
    }
    this.#validatePriority(item.priority);
    if (!Number.isInteger(item.sequence) || item.sequence < 1) {
      throw new PriorityQueueError("Saved queue data contains an invalid item sequence.");
    }
    if (!Number.isInteger(item.version) || item.version < 1) {
      throw new PriorityQueueError("Saved queue data contains an invalid item version.");
    }
    this.#cloneJson(item.value);
  }

  #cloneJson(value) {
    const serialized = JSON.stringify(value);
    if (serialized === undefined) throw new PriorityQueueError("Value must be JSON-serializable.");
    return JSON.parse(serialized);
  }

  #toPublicItem(item) {
    return { id: item.id, priority: item.priority, value: this.#cloneJson(item.value), sequence: item.sequence };
  }
}

module.exports = PersistentPriorityQueue;
module.exports.PersistentPriorityQueue = PersistentPriorityQueue;
module.exports.PriorityQueueError = PriorityQueueError;
module.exports.EmptyQueueError = EmptyQueueError;
module.exports.ItemNotFoundError = ItemNotFoundError;
