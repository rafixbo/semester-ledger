// Auto-categorisation rules and the default student category set.

/**
 * First matching rule wins. A rule is { keyword, category }; the
 * keyword is matched as a case-insensitive substring of the
 * transaction description (also merchant/note when present).
 * `tx` may be a transaction object or a plain description string.
 * Returns the category name, or null when no rule matches.
 */
export function applyRules(tx, rules) {
  const haystack = (typeof tx === 'string'
    ? tx
    : [tx?.description, tx?.merchant, tx?.note].filter(Boolean).join(' ')
  ).toLowerCase();
  if (!haystack) return null;
  for (const rule of rules || []) {
    const keyword = String(rule?.keyword || '').trim().toLowerCase();
    if (keyword && haystack.includes(keyword)) return rule.category;
  }
  return null;
}

/**
 * Default categories for a student budget. kind is 'expense' or
 * 'income'; color is a hex value for charts and chips.
 */
export function defaultCategories() {
  return [
    { name: 'Food', icon: '🍔', color: '#E8590C', kind: 'expense' },
    { name: 'Transport', icon: '🚌', color: '#1971C2', kind: 'expense' },
    { name: 'Tuition', icon: '🎓', color: '#7048E8', kind: 'expense' },
    { name: 'Coaching', icon: '📚', color: '#5F3DC4', kind: 'expense' },
    { name: 'Books', icon: '📖', color: '#2B8A3E', kind: 'expense' },
    { name: 'Mobile Recharge', icon: '📱', color: '#0CA678', kind: 'expense' },
    { name: 'Rent', icon: '🏠', color: '#A61E4D', kind: 'expense' },
    { name: 'Utilities', icon: '💡', color: '#E67700', kind: 'expense' },
    { name: 'Entertainment', icon: '🎬', color: '#D6336C', kind: 'expense' },
    { name: 'Health', icon: '💊', color: '#C92A2A', kind: 'expense' },
    { name: 'Shopping', icon: '🛍️', color: '#862E9C', kind: 'expense' },
    { name: 'Exam Fees', icon: '📝', color: '#364FC7', kind: 'expense' },
    { name: 'Stationery', icon: '✏️', color: '#087F5B', kind: 'expense' },
    { name: 'Other', icon: '🧾', color: '#868E96', kind: 'expense' },
    { name: 'Income', icon: '💰', color: '#2F9E44', kind: 'income' },
    { name: 'Scholarship', icon: '🏅', color: '#F08C00', kind: 'income' },
    { name: 'Family', icon: '👨‍👩‍👧', color: '#1098AD', kind: 'income' },
    { name: 'Part-time Job', icon: '💼', color: '#1C7ED6', kind: 'income' },
    { name: 'Tuition Income', icon: '🧑‍🏫', color: '#37B24D', kind: 'income' },
  ];
}
