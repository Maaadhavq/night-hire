// Small formatting and word helpers for the morning letter.

const IST = 5.5 * 3600_000;
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function clock(ms: number): string {
  const d = new Date(ms + IST);
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

export function day(ms: number): string {
  const d = new Date(ms + IST);
  return `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}

export function duration(ms: number): string {
  if (ms < 60_000) {
    return `${Math.round(ms / 1_000)} s`;
  }
  if (ms < 3_600_000) {
    return `${Math.round(ms / 60_000)} min`;
  }
  const hours = Math.floor(ms / 3_600_000);
  const minutes = Math.round((ms % 3_600_000) / 60_000);
  return `${hours} h ${minutes} min`;
}

export function plural(n: number, word: string): string {
  if (n === 1) {
    return `1 ${word}`;
  }
  return `${n} ${word}s`;
}

export function listed(items: string[]): string {
  if (items.length === 0) {
    return "";
  }
  if (items.length === 1) {
    return items[0];
  }
  if (items.length === 2) {
    return `${items[0]} and ${items[1]}`;
  }
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

export function versionName(image: string): string {
  const s = String(image ?? "");
  const m = /(python|node):(\d+(?:\.\d+)?)/.exec(s);
  if (!m) {
    return s;
  }
  return `${m[1] === "python" ? "Python" : "Node"} ${m[2]}`;
}

export function versionList(names: string[]): string {
  const formatted = names.map(versionName);
  const unique = [...new Set(formatted)];
  unique.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  if (unique.length === 0) {
    return "";
  }
  const parts = unique.map((u) => {
    const m = /^([A-Za-z]+)\s+(\S.*)$/.exec(u);
    return m ? { prefix: m[1], ver: m[2] } : { prefix: "", ver: u };
  });
  const firstPrefix = parts[0].prefix;
  if (firstPrefix && parts.every((p) => p.prefix === firstPrefix)) {
    const vers = parts.map((p) => p.ver).join(", ");
    return `${firstPrefix} ${vers}`;
  }
  return unique.join(", ");
}

export function sentence(text: string): string {
  const t = String(text ?? "").trim();
  if (!t) {
    return "";
  }
  const clean = t.replace(/[.]{1,99}$/, "");
  return `${clean}.`;
}

export function escapeHtml(text: string): string {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}
