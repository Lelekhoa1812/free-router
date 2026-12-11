/**
 * A mechanical check for the AI-writing tells the humanizer prompt forbids. It is a lint, not a detector of
 * authorship: it counts surface patterns so outputs can be compared and regressions caught. No imports, so the
 * Playground can run it in the browser.
 */
export interface TellHit { id: string; label: string; count: number; samples: string[] }

const STOCK_WORDS = ["additionally", "align with", "bolster", "bolstered", "crucial", "deep dive", "delve", "delves", "delving", "enduring", "garner", "interplay", "intricate", "intricacies", "meticulous", "meticulously", "pivotal", "showcase", "showcases", "showcasing", "tapestry", "testament", "underscore", "underscores", "underscoring", "vibrant", "landscape"];

const PATTERNS: Array<{ id: string; label: string; re: RegExp }> = [
  { id: "dash", label: "Em or en dash", re: /[—–]| -- /g },
  { id: "not-x-but-y", label: "Not X but Y", re: /\bnot (?:just|only|merely) [^.?!\n]{1,80}?\bbut\b|\bit'?s not [^.?!\n]{1,60}?[,;] it'?s\b|\bisn'?t (?:just|only|merely|about)\b/gi },
  { id: "chatbot", label: "Chatbot wrapper", re: /\b(?:great question|certainly!|of course!|i hope this helps|let me know if|would you like me to|feel free to|happy to help)\b/gi },
  { id: "run-up", label: "Run-up before the point", re: /\b(?:let'?s dive in|let'?s break (?:this|it) down|here'?s (?:what you need to know|the thing)|without further ado|real talk|let'?s be honest)\b/gi },
  { id: "deep-saying", label: "Saying that sounds deep", re: /\b(?:the real question is|at its core|what really matters|the heart of the matter|at the end of the day)\b/gi },
  { id: "significance", label: "Inflated significance", re: /\b(?:plays? a (?:key|crucial|pivotal|vital) role|a pivotal moment|stands as a testament|lasting legacy|setting the stage|evolving landscape|the future looks bright|exciting times ahead)\b/gi },
  { id: "knowledge-limit", label: "Knowledge-limit talk", re: /\b(?:as of my (?:last|latest) (?:update|training)|based on (?:the )?available information|while (?:specific )?details are limited)\b/gi },
  { id: "bold-label", label: "Bold label list item", re: /^\s*(?:[-*]|\d+\.)\s+\*\*[^*\n]{1,60}:?\*\*:?/gm },
  { id: "closer", label: "Dramatic closer", re: /\b(?:let that sink in|read that again|that is the real win|and that'?s the point)\b/gi },
];

export function findTells(text: string): TellHit[] {
  const hits: TellHit[] = [];
  // Code is exempt: dashes and words inside code are not prose.
  const prose = text.replace(/```[\s\S]*?```/g, " ").replace(/`[^`\n]*`/g, " ").replace(/https?:\/\/\S+/g, " ");
  for (const pattern of PATTERNS) {
    const matches = prose.match(pattern.re) ?? [];
    if (matches.length) hits.push({ id: pattern.id, label: pattern.label, count: matches.length, samples: [...new Set(matches.map((m) => m.trim()))].slice(0, 3) });
  }
  const words = STOCK_WORDS.flatMap((word) => prose.match(new RegExp(`\\b${word.replace(/ /g, "\\s+")}\\b`, "gi")) ?? []);
  if (words.length) hits.push({ id: "stock-word", label: "Stock AI word", count: words.length, samples: [...new Set(words.map((w) => w.toLowerCase()))].slice(0, 5) });
  return hits;
}

export function tellCount(text: string): number {
  return findTells(text).reduce((total, hit) => total + hit.count, 0);
}
