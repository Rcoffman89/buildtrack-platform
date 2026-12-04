// The standard construction budget categories, in their standard order. Since migration 0020
// every client keeps its own list in the spend_categories table (construction clients start
// with exactly these 12), and the app reads that list through useOrg(). This fixed list is
// only used until 0020 has been run, so the app keeps working before and after the script.
export const CATEGORY_OPTIONS = [
  "Design",
  "Approvals/Permits",
  "Sitework",
  "Foundation",
  "Structural",
  "MEP",
  "Interior Finishes",
  "FF&E",
  "Long-lead Equipment",
  "Closeout",
  "Contingency",
  "Other",
];

// Options for a category picker: the client's visible categories, plus the value already on the
// row when it isn't one of them (a hidden category), so editing an old row never blanks it.
export function categoryChoices(names, current) {
  if (current && !names.includes(current)) return [...names, current];
  return names;
}
