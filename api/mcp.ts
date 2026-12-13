import { mcp } from "../server/mcp.js";
export default {
  fetch(req: Request) {
    return mcp(req);
  },
};
