import { readFileSync } from "node:fs";
import { authCookiesFor, readDevEnv } from "./lib.mts";
const env = readDevEnv();
const fx = JSON.parse(readFileSync(process.argv[2], "utf8"));
const asHeader = (c: { name: string; value: string }[]) => c.map((x) => `${x.name}=${x.value}`).join("; ");
const gp = `${env.SEED_USER_PASSWORD}-guard`;
const users: [string, string | null][] = [
  ["未ログイン", null],
  ["未同意", asHeader(await authCookiesFor("guard-noconsent@example.com", gp, "localhost"))],
  ["同意済・未連携", asHeader(await authCookiesFor("guard-nomusic@example.com", gp, "localhost"))],
  ["e2e（本人）", asHeader(await authCookiesFor(fx.email, `${env.SEED_USER_PASSWORD}-e2e`, "localhost"))],
  ["seed（他人）", asHeader(await authCookiesFor(env.SEED_USER_EMAIL, env.SEED_USER_PASSWORD, "localhost"))],
];
const norm = (h: string) => (h.match(/<body[^>]*>([\s\S]*)<\/body>/)?.[1] ?? "").replace(/<script[\s\S]*?<\/script>/g, "").replace(/<!--.*?-->/g, "");
const paths = [`/journey/${fx.journeyId}/result`, `/journey/${fx.journeyId}/map`, `/journey/${fx.journeyId}`, `/journey/${fx.journeyId}/transport`, "/journey", "/journey/record", "/"];
let n = 0, d = 0;
for (const [label, cookie] of users) for (const path of paths) {
  const [a, b] = await Promise.all([process.argv[3], process.argv[4]].map(async (base) => {
    const r = await fetch(base + path, { redirect: "manual", headers: cookie ? { cookie } : {} });
    const html = r.status === 200 ? await r.text() : r.status === 404 ? "<404>" : "";
    return `${r.status} ${r.headers.get("location") ?? ""} ${html.match(/NEXT_REDIRECT;[a-z]+;([^;]+);/)?.[1] ?? ""}|${norm(html)}`;
  }));
  n++; if (a !== b) { d++; console.log(`DIFF ${label} ${path.replace(fx.journeyId, "<id>")}: ${a.slice(0, 60)} || ${b.slice(0, 60)}`); }
  else if (process.argv[5] === "show") console.log(`same ${label} ${path.replace(fx.journeyId, "<id>")}: ${a.slice(0, 40)}`);
}
console.log(`compared ${n}: ${d} differences`);
