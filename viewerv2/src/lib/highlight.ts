// Tiny single-pass highlighter for Java / TypeScript excerpts. Output is escaped before any markup.
const KW =
  "import|export|from|public|private|protected|static|final|class|interface|return|if|else|for|while|const|let|new|this|async|await|void|extends|implements|try|catch|throw|switch|case|default";
const TOK = new RegExp(
  String.raw`(\/\/.*$|\/\*.*?(?:\*\/|$)|^\s*\*.*$|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|` +
    "`[^`]*`" +
    String.raw`)|\b(${KW})\b`,
  "g",
);
const esc = (x: string) => x.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function highlight(line: string): string {
  let out = "";
  let last = 0;
  for (const m of line.matchAll(TOK)) {
    const i = m.index ?? 0;
    out += esc(line.slice(last, i));
    const cls = m[1] ? (/^(\/|\s*\*)/.test(m[1]) ? "tok-c" : "tok-s") : "tok-k";
    out += `<span class="${cls}">${esc(m[0])}</span>`;
    last = i + m[0].length;
  }
  return out + esc(line.slice(last));
}
