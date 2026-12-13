import { invoiceApi } from "../server/invoices.js";
export default {
  fetch(req: Request) {
    return invoiceApi(req);
  },
};
