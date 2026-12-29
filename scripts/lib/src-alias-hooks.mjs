// scripts から src/lib のコードをそのまま呼ぶための、"@/..." の解決（tsconfig の paths "@/*" → "src/*" と同じ規則）。
// Next.js のビルドではなく node で直接動かすスクリプトだけが使う。アプリの動作には関係しない。
// 使い方：スクリプトの先頭で module.register(new URL("./lib/src-alias-hooks.mjs", import.meta.url)) を呼んでから、
// src のモジュールを動的 import する。
import { existsSync, statSync } from "node:fs";
import { dirname, resolve as resolvePath } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const SRC = resolvePath(dirname(fileURLToPath(import.meta.url)), "../../src");

function candidates(base) {
  return [base, `${base}.ts`, `${base}.tsx`, resolvePath(base, "index.ts")];
}

export async function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith("@/")) {
    const base = resolvePath(SRC, specifier.slice(2));
    const found = candidates(base).find((path) => existsSync(path) && statSync(path).isFile());
    if (found) return nextResolve(pathToFileURL(found).href, context);
  }
  return nextResolve(specifier, context);
}
