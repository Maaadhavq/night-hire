// Facts for Tirion, which works without a network: which PyPI package an import comes from, which Debian package holds a
// system library, which release has a ready-made build, and which loose requirements now install a new major version.
import { describeWheelFix, failingPackage, findWheelFix, newestMajors, type WheelFix } from "./pypi.js";

/** Imports whose PyPI package has another name (or needs an extra to work without a compiler). */
const PACKAGE_OF: Record<string, string> = {
  psycopg: "psycopg[binary]",
  psycopg2: "psycopg2-binary",
  cv2: "opencv-python-headless",
  PIL: "pillow",
  sklearn: "scikit-learn",
  yaml: "PyYAML",
  dotenv: "python-dotenv",
  bs4: "beautifulsoup4",
  jose: "python-jose[cryptography]",
  jwt: "PyJWT",
  multipart: "python-multipart",
  skimage: "scikit-image",
  fitz: "PyMuPDF",
};

/** Debian and Ubuntu packages for system libraries that slim images and fresh servers lack. */
const APT_OF: Record<string, string> = {
  "libgomp.so.1": "libgomp1",
  "libGL.so.1": "libgl1",
  "libglib-2.0.so.0": "libglib2.0-0",
  "libsndfile.so.1": "libsndfile1",
  "libpq.so.5": "libpq5",
  "libstdc++.so.6": "libstdc++6",
  "Python.h": "python3-dev",
  "libpq-fe.h": "libpq-dev",
};

export interface FactOps {
  wheelFix?: (pkg: string, requirements: string, py: string) => Promise<WheelFix | null>;
  majors?: (requirements: string) => Promise<string[]>;
}

/** What the crew can look up about this failure; an empty list when there is nothing to add. */
export async function factsFor(
  f: { cause: string; output: string; requirements: string; py?: string },
  ops: FactOps = {},
): Promise<string[]> {
  if (f.cause === "no-wheel-for-python" && f.py) {
    const pkg = failingPackage(f.output);
    const fix = pkg && f.requirements ? await (ops.wheelFix ?? findWheelFix)(pkg, f.requirements, f.py) : null;
    return fix ? [describeWheelFix(fix, f.py)] : [];
  }
  if (f.cause === "module-not-found") {
    const name = /No module named '?([\w.]+)'?/.exec(f.output)?.[1]?.split(".")[0];
    const facts = name && PACKAGE_OF[name] ? [`the import \`${name}\` comes from the PyPI package \`${PACKAGE_OF[name]}\``] : [];
    if (name === "psycopg" && /^\s*psycopg2/im.test(f.requirements)) {
      facts.push("since SQLAlchemy 2.1 a plain `postgresql://` address uses psycopg (version 3), not psycopg2, so the project now needs both or a cap on SQLAlchemy");
    }
    return facts;
  }
  if (f.cause === "missing-system-library") {
    const lib = /([\w.+-]+\.so(?:\.\d+)*): cannot open shared object file/.exec(f.output)?.[1] ?? /fatal error: (\S+?\.h): No such file/.exec(f.output)?.[1];
    return lib && APT_OF[lib] ? [`\`${lib}\` is in the Debian and Ubuntu package \`${APT_OF[lib]}\``] : [];
  }
  if (f.cause === "tests-fail" || f.cause === "unknown") {
    const newer = f.requirements ? await (ops.majors ?? newestMajors)(f.requirements) : [];
    return newer.length ? [`these requirements have no upper limit and now install a newer major version than the project was written for: ${newer.join(", ")}`] : [];
  }
  return [];
}
