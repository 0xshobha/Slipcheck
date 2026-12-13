import { type Connect, defineConfig } from "vite";
import { reader } from "./server/reader";

function setup(server: { middlewares: Connect.Server }) {
  server.middlewares.use((req, res, next) => {
    if (req.url?.startsWith("/api/")) void reader(req, res);
    else next();
  });
}
export default defineConfig({
  plugins: [{ name: "solana-reader", configureServer: setup, configurePreviewServer: setup }],
});
