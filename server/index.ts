import { createServer } from "node:http";
import sirv from "sirv";
import { apiNode } from "./http";
import { reader } from "./reader";

const serve = sirv("dist", { etag: true });
const port = Number(process.env.PORT || 4173);
const host = process.env.HOST || "127.0.0.1";
createServer((req, res) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; object-src 'none'; base-uri 'none'",
  );
  if (req.url === "/api/ledger" && ["localhost", "127.0.0.1"].includes(host)) void apiNode(req, res);
  else if (req.url?.split("?")[0] === "/api/invoices" || req.url === "/api/mcp") void apiNode(req, res);
  else if (req.url?.startsWith("/api/")) void reader(req, res);
  else serve(req, res);
}).listen(port, host, () => console.log(`Slipcheck at http://${host}:${port}`));
