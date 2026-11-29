function snapshotOf(value, ancestors = new Set()) {
  if (value === null || typeof value === "string" || typeof value === "boolean" || Number.isFinite(value)) {
    return value;
  }

  if (typeof value !== "object" || ancestors.has(value)) {
    throw new TypeError("Un instantané doit être une valeur JSON sans cycle.");
  }
  const array = Array.isArray(value);
  const prototype = Object.getPrototypeOf(value);
  if (!array && prototype !== Object.prototype && prototype !== null) {
    throw new TypeError("Un instantané doit contenir uniquement des données JSON.");
  }

  ancestors.add(value);
  const snapshot = array
    ? Array.from(value, (entry) => snapshotOf(entry, ancestors))
    : Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, snapshotOf(entry, ancestors)]));
  ancestors.delete(value);
  return Object.freeze(snapshot);
}

function sameSnapshot(left, right) {
  if (left === right) return true;
  if (left === null || right === null || typeof left !== "object" || typeof right !== "object") return false;
  if (Array.isArray(left) !== Array.isArray(right)) return false;

  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length
    && keys.every((key) => Object.hasOwn(right, key) && sameSnapshot(left[key], right[key]));
}

function state(past, present, future, limit) {
  return Object.freeze({ past: Object.freeze(past), present, future: Object.freeze(future), limit });
}

// The limit counts the current parameter snapshot as well as the other snapshots.
export function createHistory(initialSnapshot, limit = 64) {
  if (!Number.isSafeInteger(limit) || limit < 1) {
    throw new RangeError("La limite de l’historique doit être un entier strictement positif.");
  }
  return state([], snapshotOf(initialSnapshot), [], limit);
}

export function recordHistory(history, parameters) {
  const snapshot = snapshotOf(parameters);
  if (sameSnapshot(history.present, snapshot)) return history;

  const past = [...history.past, history.present];
  if (past.length >= history.limit) past.shift();
  return state(past, snapshot, [], history.limit);
}

export function undoHistory(history) {
  if (!history.past.length) return history;
  return state(history.past.slice(0, -1), history.past.at(-1), [...history.future, history.present], history.limit);
}

export function redoHistory(history) {
  if (!history.future.length) return history;
  return state([...history.past, history.present], history.future.at(-1), history.future.slice(0, -1), history.limit);
}
