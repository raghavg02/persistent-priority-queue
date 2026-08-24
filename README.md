# Persistent Priority Queue

This project implements a persistent, double-ended priority queue in JavaScript. It fulfils the Saralweb SDE assignment requirements using file-based JSON storage and exposes the required queue operations through `module.js`.

## Requirements

- Node.js 18 or later
- No external packages are required

## Run the tests

```bash
npm test
```

or:

```bash
node --test test.js
```

## Usage

```js
const PersistentPriorityQueue = require("./module");

const queue = new PersistentPriorityQueue("./queue-data.json");

const urgent = queue.insert(1, { task: "Verify compliance document" });
queue.insert(10, { task: "Generate monthly report" });

queue.peek();                         // Lowest-priority item; does not remove it
queue.extract_min();                  // Removes the lowest-priority item
queue.extract_max();                  // Removes the highest-priority item
queue.update(urgent.id, { priority: 2 });
queue.delete(urgent.id);
queue.is_empty();
```

## API

### `insert(priority, value)`

Adds an item and returns it. `priority` must be a finite number; lower values have higher priority.

### `extract_min()`

Removes and returns the item with the lowest priority. Throws `EmptyQueueError` when the queue is empty.

### `extract_max()`

Removes and returns the item with the highest priority. Throws `EmptyQueueError` when the queue is empty.

### `peek()`

Returns the item with the lowest priority without removing it.

### `update(id, { priority, value })`

Updates the selected fields of an item and returns the new item. Throws `ItemNotFoundError` when the ID is unknown.

### `delete(id)`

Removes and returns an item by ID.

### `is_empty()`

Returns `true` when the queue contains no active items.

## Persistence

The constructor reads an existing JSON storage file. Every mutation is saved immediately. Data is first written to a temporary file and then renamed to the storage file, which reduces the risk of a partially written file.

```js
new PersistentPriorityQueue("./queue-data.json");
```

The value supplied to `insert` or `update` must be JSON-serializable.

## Implementation notes

The queue uses:

- a custom binary min-heap for minimum-priority access;
- a custom binary max-heap for maximum-priority access; and
- a `Map` keyed by ID as the source of truth.

Updates and deletions use lazy deletion: old heap snapshots are discarded only when they reach the root. This avoids linear-time removal from both heaps. Items with equal priorities are processed in insertion order.

| Operation | In-memory complexity |
| --- | --- |
| `insert` | `O(log n)` |
| `peek` | `O(1)` amortized |
| `extract_min` | `O(log n)` amortized |
| `extract_max` | `O(log n)` amortized |
| `update` | `O(log n)` |
| `delete` | `O(1)` logical deletion |
| `is_empty` | `O(1)` |

Each mutating operation also writes a complete JSON snapshot to disk. The table describes the queue algorithm; file serialisation time grows with the number and size of stored values.

## Real-world use cases

- Prioritising compliance-document expiry alerts
- Escalating payroll or invoice-approval work
- Scheduling background jobs
- Ordering support tickets by severity
