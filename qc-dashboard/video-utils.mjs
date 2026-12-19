export function mergeVideoAnswers(answers) {
  const valid = answers.filter((answer) => Array.isArray(answer?.rows));
  const rowsById = new Map();
  for (const answer of valid) {
    for (const row of answer.rows) {
      const key = String(row.materialId || row.id || row.title || '');
      if (key && !rowsById.has(key)) rowsById.set(key, row);
    }
  }
  const first = valid[0] || {};
  const rows = [...rowsById.values()];
  return {
    ...first,
    total: rows.length,
    returned: rows.length,
    rows,
    complete: answers.length > 0 && valid.length === answers.length && answers.every((answer) => answer.complete === true),
  };
}

export function mergePreviousVideoRows(current, previous, complete) {
  const now = Array.isArray(current) ? current : [];
  if (complete) return now;
  const rowsById = new Map();
  for (const row of [...(Array.isArray(previous) ? previous : []), ...now]) {
    const key = String(row.materialId || row.id || row.title || '');
    if (key) rowsById.set(key, row);
  }
  return [...rowsById.values()];
}
