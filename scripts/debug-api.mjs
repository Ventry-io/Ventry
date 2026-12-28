// Usage: npm run debug:api -- <user id or email>      shows what can be tested with this user
//        npm run debug:api -- '{"action":"push",...}'  sends a request, see docs/debug-api.md
import { readFileSync } from "node:fs";
import { request } from "node:https";

const input = process.argv[2];
if (!input) {
  console.error("Give a user or a JSON request, see docs/debug-api.md");
  process.exit(1);
}
const body = input.trimStart().startsWith("{") ? input : null;
const req = request({
  host: "127.0.0.1", port: 3443, servername: "ventry.localhost", ca: readFileSync("certs/ventry-local-ca.pem"),
  method: body ? "POST" : "GET", path: `/api/debug${body ? "" : `?user=${encodeURIComponent(input)}`}`,
  headers: { Host: "ventry.localhost:3443", "Content-Type": "application/json", "X-Debug-Secret": process.env.DEBUG_API_SECRET ?? "" },
}, async res => {
  const text = await res.setEncoding("utf8").toArray();
  console.log(res.statusCode, text.join(""));
  process.exitCode = res.statusCode < 400 ? 0 : 1;
});
req.on("error", error => { console.error(`Is the dev server running? ${error.message}`); process.exitCode = 1; });
req.end(body ?? undefined);
