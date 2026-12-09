/**
 * Every bit of Chinese the editor shows has to go through tx() and have an English entry in lib/i18n-en.ts.
 * The editor's sources are read as text: Chinese in comments is fine, Chinese in a plain string must be an EN key,
 * and Chinese anywhere else (JSX text, a template literal with ${}) is a string someone forgot to translate.
 */
import {readdirSync, readFileSync, statSync} from "node:fs";
import {join, relative} from "node:path";
import {afterEach, describe, expect, it} from "vitest";
import {EN} from "../i18n-en";
import {setLang, tx, txList} from "../i18n";

const ROOT = join(__dirname, "../..");
const DIRS = ["app/edit", "components/editor", "lib/film"];
const HAN = /[㐀-鿿]/;

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) return n === "__tests__" ? [] : files(p);
    return /\.(tsx?)$/.test(n) ? [p] : [];
  });
}

/** Splits source into plain strings (no ${}) and everything else, comments dropped. */
function scan(src: string): {strings: string[]; rest: string} {
  const strings: string[] = [];
  let rest = "";
  let i = 0;
  while (i < src.length) {
    const c = src[i], d = src[i + 1];
    if (c === "/" && d === "/") {
      while (i < src.length && src[i] !== "\n") i++;
    } else if (c === "/" && d === "*") {
      i = src.indexOf("*/", i + 2) + 2;
    } else if (c === '"' || c === "'" || c === "`") {
      let j = i + 1, s = "", dynamic = false;
      while (j < src.length && src[j] !== c) {
        if (src[j] === "\\") {
          s += src[j + 1];
          j += 2;
          continue;
        }
        if (c === "`" && src[j] === "$" && src[j + 1] === "{") {
          // a ${...}: its code is scanned as code, the literal text around it may not hold Chinese
          dynamic = true;
          let depth = 1, k = j + 2;
          while (k < src.length && depth) {
            if (src[k] === "{") depth++;
            else if (src[k] === "}") depth--;
            k++;
          }
          const inner = scan(src.slice(j + 2, k - 1));
          strings.push(...inner.strings);
          rest += inner.rest;
          s += "\u0000";
          j = k;
          continue;
        }
        s += src[j++];
      }
      if (dynamic) rest += s; // any Chinese here is untranslatable
      else strings.push(s);
      i = j + 1;
    } else {
      rest += c;
      i++;
    }
  }
  return {strings, rest};
}

describe("editor text is translated", () => {
  const all = DIRS.flatMap((d) => files(join(ROOT, d)));
  const found = all.map((f) => ({f: relative(ROOT, f), ...scan(readFileSync(f, "utf8"))}));

  it("has no Chinese outside plain strings", () => {
    const bad = found.flatMap(({f, rest}) => rest.split("\n").filter((l) => HAN.test(l)).map((l) => `${f}: ${l.trim()}`));
    expect(bad).toEqual([]);
  });

  it("has an English entry for every Chinese string", () => {
    const missing = [...new Set(found.flatMap(({strings}) => strings.filter((s) => HAN.test(s) && !(s in EN))))];
    expect(missing).toEqual([]);
  });

  it("keeps the {placeholders} of each entry", () => {
    const names = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    const bad = Object.entries(EN).filter(([zh, en]) => names(zh).join() !== names(en).join());
    expect(bad).toEqual([]);
  });

  it("has no Chinese left in the English", () => {
    expect(Object.entries(EN).filter(([, en]) => HAN.test(en))).toEqual([]);
  });
});

describe("tx", () => {
  afterEach(() => setLang("zh"));
  it("gives the Chinese, or the English once switched, and fills {names}", () => {
    expect(tx("已保存（旧版本在 {backup}）", {backup: "a.html"})).toBe("已保存（旧版本在 a.html）");
    setLang("en");
    expect(tx("导出")).toBe("Export");
    expect(tx("已保存（旧版本在 {backup}）", {backup: "a.html"})).toBe(EN["已保存（旧版本在 {backup}）"].replace("{backup}", "a.html"));
    expect(tx("还没翻译的话")).toBe("还没翻译的话");
    expect(txList(["a", "b"])).toBe("a, b");
  });
});
