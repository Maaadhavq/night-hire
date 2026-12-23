// The morning letter as one self-contained web page.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { readNight } from "../src/report/night.js";
import { page } from "../src/report/page.js";
import { buildMorningReport } from "../src/report.js";
import { busyNight, nightOnDisk } from "./helpers/night.js";

const html = page(readNight(busyNight().input));

test("the page answers the question first, then shows every project on every version", () => {
  assert.match(html, /^<!DOCTYPE html>\n<html lang="en">/);
  assert.match(html, /<title>Morning letter, Wed 23 Dec<\/title>/);
  assert.match(html, /<h1>Good morning,<\/h1>/);
  assert.match(html, /<li class="works"><b>2<\/b> yes<\/li>/);
  assert.match(html, /<li class="fixed"><b>2<\/b> fixed tonight, for you to review<\/li>/);
  assert.match(html, /<li class="needs"><b>1<\/b> need you<\/li>/);
  assert.match(html, /<li class="waiting"><b>1<\/b> waiting for Tirion<\/li>/);
  const row = (repo: string) => new RegExp(`<tr><th scope="row">${repo}</th>(.*?)</tr>`).exec(html)![1];
  assert.equal(row("job-finder"), '<td><span class="works">works</span></td>'.repeat(3));
  assert.equal(row("beacon"), '<td><span class="works">works</span></td><td></td><td><span class="fixed"><a href="https://github.com/me/beacon/pull/1">fixed, #1</a></span></td>');
  assert.equal(row("chat"), '<td></td><td></td><td><span class="needs">needs you</span></td>');
  assert.equal(row("quiz"), '<td><span class="waiting">waiting</span></td>');
  assert.equal(html.match(/<table>/g)!.length, 2, "one table for Python, one for Node");
});

test("the night is drawn: hours, new hires, Tirion, and every planned kill", () => {
  const svg = /<svg[\s\S]*?<\/svg>/.exec(html)![0];
  assert.match(svg, /role="img" aria-label="The night from 02:04 to 08:34: 9 first days, 2 Tirion sessions, 2 planned kills"/);
  for (const hour of ["03:00", "04:00", "05:00", "06:00", "07:00", "08:00"]) assert.ok(svg.includes(`>${hour}</text>`), hour);
  assert.equal(svg.match(/kill -9/g)!.length, 2);
  assert.equal(svg.match(/stroke="var\(--works\)"/g)!.length, 1);
  assert.equal(svg.match(/stroke="var\(--needs\)"/g)!.length, 1);
  assert.equal(svg.match(/stroke="var\(--fixed\)"/g)!.length, 2);
  assert.match(html, /class="legend"[\s\S]*got through[\s\S]*got stuck[\s\S]*Tirion at work[\s\S]*killed on purpose/);
});

test("two kills close together share one label, and the diary stands below the picture", () => {
  const n = nightOnDisk();
  n.check("app", "3.14");
  n.event(0, "START", null, "started");
  for (const min of [234, 245, 300]) n.event(min, "CHAOS", null, "planned kill -9");
  n.event(390, "END", null, "ended");
  const close = page(readNight(n.input)), svg = /<svg[\s\S]*?<\/svg>/.exec(close)![0];
  assert.equal(svg.match(/stroke="var\(--kill\)"/g)!.length, 3);
  assert.equal(svg.match(/kill -9<\/text>/g)!.length, 2);
  assert.match(html, /<\/svg>[\s\S]*<ul class="diary"><li><time>02:04<\/time><span>First day\. Nobody is here to ask, so I read the README\.<\/span><\/li>/);
  assert.ok(html.includes("<li><time>03:22</time><span>Somebody pulls my plug (<code>kill -9</code>). I come back and go on with beacon in the middle: 3 steps are done, and stay done.</span></li>"));
});

test("the same facts as the letter, with code as code", () => {
  for (const part of ["Ready for your review (2)", "First tickets (1)", "Needs you (2)", "Waiting for Tirion (1)", "What went wrong", "See you tonight,", "P.S. 2 of these pull requests share one line", "change pandas to <code>pandas&gt;=2.0.0,&lt;3</code>", "Don&#039;t use <code>utcnow</code>.", "SonarQube found a password or key in the code (app/config.py line 30)"]) assert.ok(html.includes(part), part);
});

test("the last line names the numbers, and a command that a reader can type", () => {
  const footer = /<footer>([\s\S]*?)<\/footer>/.exec(html)![1];
  for (const part of ["9 first days", "2 Tirion sessions", "model bill: $0 (free tiers)", "<code>npx tsx src/cli.ts verify</code>"]) assert.ok(footer.includes(part), `${part}: ${footer}`);
});

test("nothing from outside: no scripts, no fonts, no images, and names are never HTML", () => {
  assert.doesNotMatch(html, /<script|<link|<img|@import|url\(/);
  const n = nightOnDisk();
  n.check("a<b>&c", "3.14", { status: "fail", cause: "tests-fail", summary: "<script>alert(1)</script>", fingerprint: "eeeeeeeeeee1" });
  n.fix("eeeeeeeeeee1", "a<b>&c", { title: "x", pr: { number: 1, url: "javascript:alert(1)" } });
  const odd = page(readNight(n.input));
  assert.ok(odd.includes("a&lt;b&gt;&amp;c"));
  assert.doesNotMatch(odd, /<script|href="javascript/);
});

test("both forms are written next to the night's log", () => {
  const n = busyNight();
  const out = buildMorningReport(n.input);
  assert.equal(fs.readFileSync(n.file("morning-report.md"), "utf8"), out.markdown);
  assert.equal(fs.readFileSync(n.file("morning-report.html"), "utf8"), out.html);
});

test("a night that ran on another computer: its log is here, what its checks found is not, and the letter from that morning stays", () => {
  const n = busyNight();
  const { markdown } = buildMorningReport(n.input);
  const elsewhere = { ...n.input, workDir: path.join(n.input.workDir, "another-computer") };
  assert.throws(() => buildMorningReport(elsewhere), (e: Error) => e.message.includes(`${n.input.nightId} ran on another computer`) && e.message.includes(path.join(n.input.runsDir, n.input.nightId)));
  assert.equal(fs.readFileSync(n.file("morning-report.md"), "utf8"), markdown, "nothing was written over it");
  const quiet = nightOnDisk();
  quiet.event(0, "START", null, "started");
  assert.match(buildMorningReport(quiet.input).markdown, /Good morning/, "a night without a single check still gets its letter");
});
