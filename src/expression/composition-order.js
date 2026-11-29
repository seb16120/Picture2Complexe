export function moveStep(items, from, to) {
  if (!Number.isInteger(from) || !Number.isInteger(to)
    || from < 0 || to < 0 || from >= items.length || to >= items.length || from === to) return items;

  const result = items.slice();
  const [step] = result.splice(from, 1);
  result.splice(to, 0, step);
  return result;
}
