/**
 * A row's contact as the shortlist shows it: who, then what the file says about them. Display only:
 * no word is added, changed or dropped, and ranking, the intro and the export keep the file's value.
 */
export type ContactText = { name: string | null; detail: string | null };

/**
 * Some files put the role in the name cell ("Dana Ruiz, President") and have no title. Then the
 * part after the first comma, or from the first bracket, is shown under the name like a title. A
 * bracket inside the name ("Dana (Day) Ruiz") stays in it.
 * With a title in the file the name is shown whole.
 */
export function contactText(name: string | null, title: string | null): ContactText {
  if (name === null || title !== null) return { name, detail: title };
  const inside = /^\s*[^\s,()]+\s+\([^()]*\)\s+(?=\p{L})/u.exec(name)?.[0].length ?? 0;
  const found = name.slice(inside).search(/,\s|\s\(/);
  const cut = found < 0 ? found : inside + found;
  if (cut <= 0) return { name, detail: null };
  return { name: name.slice(0, cut), detail: name.slice(cut).replace(/^,?\s+/, "") };
}

/** Longer than this, a name or a detail is cut to one line, with Show more. */
const ONE_LINE = 34;

export function isLongContact({ name, detail }: ContactText): boolean {
  return (name?.length ?? 0) > ONE_LINE || (detail?.length ?? 0) > ONE_LINE;
}
