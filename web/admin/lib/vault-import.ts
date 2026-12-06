export type ParsedSecret = { name: string; value: string };

const KEY_RE = /^[A-Za-z_][A-Za-z0-9_.-]*$/;

function unquote(raw: string): string {
  const v = raw.trim();
  if (v.length >= 2 && v.startsWith('"') && v.endsWith('"')) {
    return v
      .slice(1, -1)
      .replace(/\\n/g, "\n")
      .replace(/\\r/g, "\r")
      .replace(/\\t/g, "\t")
      .replace(/\\"/g, '"')
      .replace(/\\\\/g, "\\");
  }
  if (v.length >= 2 && v.startsWith("'") && v.endsWith("'")) return v.slice(1, -1);
  // unquoted: strip trailing inline comment
  return v.replace(/\s+#.*$/, "");
}

function parseDotenv(text: string): ParsedSecret[] {
  const out: ParsedSecret[] = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i]!.trim();
    if (!line || line.startsWith("#")) continue;
    line = line.replace(/^export\s+/, "");
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const name = line.slice(0, eq).trim();
    if (!KEY_RE.test(name)) continue;
    let rest = line.slice(eq + 1);
    // multi-line double-quoted value
    const t = rest.trimStart();
    if (t.startsWith('"') && !/^"([^"\\]|\\.)*"/.test(t)) {
      while (i + 1 < lines.length && !/"\s*$/.test(rest)) {
        i++;
        rest += "\n" + lines[i];
      }
    }
    out.push({ name, value: unquote(rest) });
  }
  return out;
}

function parseJson(text: string): ParsedSecret[] | null {
  try {
    const data = JSON.parse(text) as unknown;
    if (!data || typeof data !== "object" || Array.isArray(data)) return null;
    return Object.entries(data as Record<string, unknown>)
      .filter(([, v]) => v !== null && typeof v !== "object")
      .map(([name, v]) => ({ name, value: String(v) }));
  } catch {
    return null;
  }
}

function parseYaml(text: string): ParsedSecret[] {
  const out: ParsedSecret[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const m = /^([A-Za-z_][A-Za-z0-9_.-]*)\s*:\s*(.*)$/.exec(line);
    if (m && m[2] !== "") out.push({ name: m[1]!, value: unquote(m[2]!) });
  }
  return out;
}

function parseCsv(text: string): ParsedSecret[] {
  const out: ParsedSecret[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const i = line.indexOf(",");
    if (i <= 0) continue;
    const name = line.slice(0, i).trim().replace(/^"|"$/g, "");
    if (!KEY_RE.test(name) || name.toLowerCase() === "key") continue;
    out.push({ name, value: unquote(line.slice(i + 1)) });
  }
  return out;
}

/** Best-effort parser for .env, .json (flat), .yml (flat) and .csv (key,value) text. */
export function parseSecrets(text: string, filename?: string): ParsedSecret[] {
  const ext = filename?.split(".").pop()?.toLowerCase() ?? "";
  let list: ParsedSecret[];
  const trimmed = text.trim();
  if (ext === "json" || trimmed.startsWith("{")) {
    list = parseJson(trimmed) ?? parseDotenv(text);
  } else if (ext === "yml" || ext === "yaml") {
    list = parseYaml(text);
  } else if (ext === "csv") {
    list = parseCsv(text);
  } else {
    list = parseDotenv(text);
  }
  // last one wins on duplicates
  const map = new Map<string, string>();
  for (const s of list) map.set(s.name, s.value);
  return [...map.entries()].map(([name, value]) => ({ name, value }));
}

export function generateSecretValue(length = 32): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
  const buf = new Uint32Array(length);
  crypto.getRandomValues(buf);
  return Array.from(buf, (n) => alphabet[n % alphabet.length]).join("");
}
