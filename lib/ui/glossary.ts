/** The three words the product uses, defined once in plain language. The patient graph, /learn and the tour all read this. */
export const GLOSSARY = [
  { term: 'hop', plain: 'one drug-to-drug link. "Direct" means one hop; "through 1 other drug" means two hops.' },
  { term: 'hidden pathway', plain: 'a chain of links that joins two drugs through others. A pairwise lookup cannot see it; the graph can.' },
  { term: 'bridge drug', plain: 'a drug in the middle of such a chain. It need not be one the patient takes with both ends.' },
] as const;
