// Facts from PyPI for the Fixer: which release of a pinned package is the oldest that installs on a given Python
// without compiling (it has a ready-made build, a "wheel"). Tirion has no network, so the crew looks this up for it.
// Read-only JSON API calls, paced, cached for the night.
import path from "node:path";
import { workDir } from "./paths.js";
import { loadJson, saveJson } from "./state.js";

export interface WheelFix {
  /** The pinned package to raise. */
  pkg: string;
  from: string;
  to: string;
  /** Set when the package that fails to build is a dependency pinned exactly by `pkg`. */
  via?: { dep: string; version: string };
}

export type Fetcher = (url: string) => Promise<any | null>;

const norm = (name: string) => name.toLowerCase().replace(/[-_.]+/g, "-");
const cachePath = () => path.join(workDir, "pypi-cache.json");

const politeFetch: Fetcher = async (url) => {
  const cache: Record<string, any> = loadJson(cachePath(), {});
  if (url in cache) return cache[url];
  await new Promise((r) => setTimeout(r, 150)); // gentle on PyPI
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(15_000), headers: { "User-Agent": "night-hire (github.com/Maaadhavq/night-hire)" } });
    const body = res.ok ? await res.json() : null;
    const slim = body ? { requires_dist: body.info?.requires_dist ?? [], releases: body.releases ? Object.keys(body.releases) : undefined, files: (body.urls ?? []).map((u: any) => u.filename) } : null;
    cache[url] = slim;
    saveJson(cachePath(), cache);
    return slim;
  } catch {
    return null;
  }
};

/** Pins written as name==version (extras allowed) in a requirements file. */
export function parsePins(requirements: string): Map<string, { name: string; version: string }> {
  const pins = new Map<string, { name: string; version: string }>();
  for (const raw of requirements.split("\n")) {
    const m = /^\s*([A-Za-z0-9][A-Za-z0-9_.-]*)(?:\[[^\]]*\])?\s*==\s*([^\s;#,]+)/.exec(raw);
    if (m) pins.set(norm(m[1]), { name: m[1], version: m[2] });
  }
  return pins;
}

/** True if one of these wheel file names installs on CPython `py` (e.g. "3.14") on Linux x86_64 without compiling. */
export function hasWheelFor(files: string[], py: string): boolean {
  const [major, minor] = py.split(".").map(Number);
  const cp = `cp${major}${minor}`;
  return files.some((f) => {
    if (!f.endsWith(".whl")) return false;
    if (/-py3-none-any\.whl$|-py2\.py3-none-any\.whl$/.test(f)) return true;
    const linux = /-[^-]*manylinux[^-]*x86_64[^-]*\.whl$/.test(f);
    if (!linux) return false;
    if (f.includes(`-${cp}-${cp}-`)) return true;
    const abi3 = /-cp3(\d+)-abi3-/.exec(f);
    return !!abi3 && Number(abi3[1]) <= minor;
  });
}

const numeric = (v: string) => /^\d+(\.\d+)*$/.test(v);
function cmp(a: string, b: string): number {
  const pa = a.split(".").map(Number), pb = b.split(".").map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}
const newerReleases = (releases: string[] | undefined, than: string) =>
  (releases ?? []).filter((v) => numeric(v) && cmp(v, than) > 0).sort(cmp).slice(0, 40);

/** The package that failed to build, from pip's error output. */
export function failingPackage(output: string): string | null {
  const m = /╰─>\s*([A-Za-z0-9][A-Za-z0-9_.-]*)/.exec(output) ?? /Failed (?:building|to build) wheel for ([A-Za-z0-9][A-Za-z0-9_.-]*)/.exec(output);
  if (m) return m[1];
  // A build that never finished: the last source archive pip downloaded is the one it was compiling.
  const sdists = [...output.matchAll(/Downloading ([A-Za-z0-9][A-Za-z0-9_.]*?(?:-[A-Za-z][A-Za-z0-9_.]*)*)-\d[^\s/]*\.tar\.gz/g)];
  return sdists.length ? sdists[sdists.length - 1][1] : null;
}

/**
 * The smallest pin change that gives `failing` a ready-made build on `py`: raise its own pin, or raise the pinned
 * package that pins it exactly (pydantic pins pydantic-core, for example). Null if PyPI doesn't say.
 */
export async function findWheelFix(failing: string, requirements: string, py: string, get: Fetcher = politeFetch): Promise<WheelFix | null> {
  const pins = parsePins(requirements);
  const target = norm(failing);
  const direct = pins.get(target);
  if (direct) {
    const meta = await get(`https://pypi.org/pypi/${direct.name}/json`);
    for (const v of newerReleases(meta?.releases, direct.version)) {
      const rel = await get(`https://pypi.org/pypi/${direct.name}/${v}/json`);
      if (rel && hasWheelFor(rel.files, py)) return { pkg: direct.name, from: direct.version, to: v };
    }
    return null;
  }
  for (const pin of [...pins.values()].slice(0, 30)) {
    const cur = await get(`https://pypi.org/pypi/${pin.name}/${pin.version}/json`);
    const pinsDep = (cur?.requires_dist ?? []).some((d: string) => norm(d.split(/[\s;<>=!~[(]/)[0]) === target);
    if (!pinsDep) continue;
    const meta = await get(`https://pypi.org/pypi/${pin.name}/json`);
    for (const v of newerReleases(meta?.releases, pin.version)) {
      const rel = await get(`https://pypi.org/pypi/${pin.name}/${v}/json`);
      const spec = (rel?.requires_dist ?? []).find((d: string) => norm(d.split(/[\s;<>=!~[(]/)[0]) === target && !d.includes("extra =="));
      const exact = spec ? /==\s*([0-9][^\s,;)]*)/.exec(spec) : null;
      if (!exact) continue;
      const dep = await get(`https://pypi.org/pypi/${failing}/${exact[1]}/json`);
      if (dep && hasWheelFor(dep.files, py)) return { pkg: pin.name, from: pin.version, to: v, via: { dep: failing, version: exact[1] } };
    }
  }
  return null;
}

export function describeWheelFix(f: WheelFix, py: string): string {
  return f.via
    ? `${f.pkg} ${f.to} is the oldest release after ${f.from} whose ${f.via.dep} (${f.via.version}) has a ready-made build for Python ${py} on Linux x86_64`
    : `${f.pkg} ${f.to} is the oldest release after ${f.from} with a ready-made build for Python ${py} on Linux x86_64`;
}

/**
 * Requirements with no upper limit whose newest release is a new major version ("pandas>=2.0.0" installs 3.1.2 today):
 * the usual reason a project that worked last year fails now.
 */
export async function newestMajors(requirements: string, get: Fetcher = politeFetch): Promise<string[]> {
  const found: string[] = [];
  for (const raw of requirements.split("\n").slice(0, 60)) {
    const m = /^\s*([A-Za-z0-9][A-Za-z0-9_.-]*)(?:\[[^\]]*\])?\s*>=\s*(\d+(?:\.\d+)*)\s*(?:[;#].*)?$/.exec(raw);
    if (!m) continue;
    const meta = await get(`https://pypi.org/pypi/${m[1]}/json`);
    const newest = ((meta?.releases ?? []) as string[]).filter(numeric).sort(cmp).pop();
    if (newest && Number(newest.split(".")[0]) > Number(m[2].split(".")[0])) found.push(`${m[1]} (asks for >=${m[2]}, installs ${newest})`);
  }
  return found;
}

const series = (v: string) => v.split(".").slice(0, 2).join(".");

/**
 * For a package whose newest release broke the project: which release series an upper limit can choose from on this
 * Python (PAD on 23 Dec: "scikit-learn>=1.3" installs 1.9, which dropped an option the project uses; only 1.7 and later
 * have a build for Python 3.14, so the limit has to be <1.8 or higher). Null when the requirement isn't open-ended.
 */
export async function releaseChoice(pkg: string, requirements: string, py: string, get: Fetcher = politeFetch): Promise<string | null> {
  const open = requirements.split("\n").map((l) => /^\s{0,99}([A-Za-z0-9][\w.-]{0,99})(?:\[[^\]]{0,99}\])?\s{0,99}(?:>=\s{0,99}(\d{1,9}(?:\.\d{1,9}){0,9})\s{0,99})?(?:[;#].*)?$/.exec(l)).find((m) => m && norm(m[1]) === norm(pkg));
  if (!open) return null;
  const meta = await get(`https://pypi.org/pypi/${open[1]}/json`);
  const releases = ((meta?.releases ?? []) as string[]).filter((v) => numeric(v) && (!open[2] || cmp(v, open[2]) >= 0)).sort(cmp);
  const all = [...new Set(releases.map(series))].slice(-12);
  if (all.length < 2) return null;
  for (const s of all) {
    const last = releases.filter((v) => series(v) === s).pop();
    const rel = await get(`https://pypi.org/pypi/${open[1]}/${last}/json`);
    if (!rel || !hasWheelFor(rel.files, py)) continue;
    return `the error comes from \`${open[1]}\`, which has no upper limit and installs ${releases[releases.length - 1]} today; its release series are ${all.join(", ")}, and ${s} is the oldest with a ready-made build for Python ${py}, so an upper limit has to allow ${s}`;
  }
  return null;
}
