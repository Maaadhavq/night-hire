// Describe code diffs in a few words for commit messages and pull request titles.

function getPackageName(line: string): string {
  const clean = line.replace(/^[+-]\s*/, "").replace(/#.*$/, "").trim();
  let endIdx = clean.length;
  for (const char of [" ", "[", "<", "=", ">", "!", "~", ";"]) {
    const idx = clean.indexOf(char);
    if (idx !== -1 && idx < endIdx) {
      endIdx = idx;
    }
  }
  return clean.slice(0, endIdx).toLowerCase();
}

export function describeChange(diff: string): string {
  const fileDiffs = diff.split(/^diff --git /m).filter(Boolean);
  const targetDiffs = fileDiffs.length > 0 ? fileDiffs : [diff];

  const reqParts: string[] = [];
  const seenPkgs = new Set<string>();
  const changedFiles = new Set<string>();
  let readmePart: string | null = null;

  for (const fdiff of targetDiffs) {
    const lines = fdiff.split("\n");
    let fileName = "";
    const bLine = lines.find(l => l.startsWith("b/"));
    if (bLine) {
      fileName = bLine.replace(/^b\//, "").trim();
    } else {
      const plusLine = lines.find(l => l.startsWith("+++ b/"));
      if (plusLine) {
        fileName = plusLine.replace(/^\+\+\+\s+b\//, "").trim();
      }
    }
    if (!fileName) { // a file that was deleted
      fileName = lines.find(l => l.startsWith("--- a/"))?.slice("--- a/".length).trim() ?? "";
    }
    if (fileName) {
      changedFiles.add(fileName);
    }

    const isNew = fdiff.includes("new file mode") || fdiff.includes("--- /dev/null");
    const isReq = /requirements.*\.txt$/i.test(fileName);
    const isReadme = /^readme(\.md)?$/i.test(fileName);

    const removedLines: string[] = [];
    const addedLines: string[] = [];

    for (const line of lines) {
      if (line.startsWith("---") || line.startsWith("+++") || line.startsWith("@@")) continue;
      if (line.startsWith("-")) {
        removedLines.push(line.slice(1));
      } else if (line.startsWith("+")) {
        addedLines.push(line.slice(1));
      }
    }

    if (isReq) {
      for (const addLine of addedLines) {
        if (!/^[a-zA-Z0-9]/.test(addLine)) continue;
        const pkg = getPackageName(addLine);
        if (seenPkgs.has(pkg)) continue;
        seenPkgs.add(pkg);

        const addedClean = addLine.replace(/#.*$/, "").trim();
        const remLine = removedLines.find(r => getPackageName(r) === pkg);

        if (!remLine) {
          reqParts.push(`add ${addedClean}`);
        } else {
          const remClean = remLine.replace(/#.*$/, "").trim();
          if (remClean.includes("==") && addedClean.includes("==")) {
            const [pName, oldVer] = remClean.split("==");
            const [, newVer] = addedClean.split("==");
            if (pName && oldVer && newVer) {
              reqParts.push(`raise ${pName.trim()} from ${oldVer.trim()} to ${newVer.trim()}`);
            } else {
              reqParts.push(`change ${pkg} to \`${addedClean}\``);
            }
          } else {
            reqParts.push(`change ${pkg} to \`${addedClean}\``);
          }
        }
      }
    } else if (isReadme && !readmePart) {
      if (isNew) {
        readmePart = "add a README with setup steps";
      } else {
        const commandStarters = ["sudo", "apt", "pip", "npm", "npx", "python", "uv", "export", "cp"];
        let foundCmd: string | null = null;
        for (const addLine of addedLines) {
          const trimmed = addLine.trim();
          const lower = trimmed.toLowerCase();
          if (commandStarters.some(cmd => lower.startsWith(cmd))) {
            foundCmd = trimmed;
            break;
          }
        }
        if (foundCmd) {
          readmePart = `README: add \`${foundCmd}\``;
        } else {
          readmePart = "README: make the setup steps clearer";
        }
      }
    }
  }

  let parts: string[] = [];
  if (reqParts.length > 0) {
    parts = reqParts;
  } else if (readmePart) {
    parts = [readmePart];
  } else {
    const fileList = Array.from(changedFiles).join(", ");
    parts = [fileList ? `change ${fileList}` : "change files"];
  }

  let selected = parts.slice(0, 4);
  let result = selected.join(", ");

  while (result.length > 110 && selected.length > 1) {
    selected.pop();
    result = selected.join(", ");
  }

  if (result.length > 110 && selected.length === 1) {
    result = result.slice(0, 110);
  }

  return result;
}
