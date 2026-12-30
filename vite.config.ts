import { type Connect, defineConfig } from "vite";
import { apiNode } from "./server/http";
import { reader } from "./server/reader";

function setup(server: { middlewares: Connect.Server }) {
  server.middlewares.use((req, res, next) => {
    if (req.url === "/api/ledger" && ["127.0.0.1", "::1"].includes(req.socket.localAddress || ""))
      void apiNode(req, res);
    else if (req.url?.split("?")[0] === "/api/invoices" || req.url === "/api/mcp")
      void apiNode(req, res);
    else if (req.url?.startsWith("/api/")) void reader(req, res);
    else next();
  });
}
export default defineConfig({
  plugins: [{ name: "solana-reader", configureServer: setup, configurePreviewServer: setup }],
});
