import type { Invoice } from "./check";
// Public invoice inputs only. All examples require fresh, independently fetched chain data.
export const examples: Invoice[] = [
  {
    network: "mainnet",
    signature:
      "3im9Jxrjw58ogmNcmWF45BkdSchg6E7kwaCzk4B2iM9GFBFSCFsaAX1rdCs7oaZQNvm41wrxQrxZRvcHLLu2cQGS",
    recipient: "R4rNJHaffSUotNmqSKNEfDcJE8A7zJUkaoM5Jkd7cYX",
    amount: "0.19",
    token: "USDC",
    invoice: "",
  },
  {
    network: "mainnet",
    signature:
      "3e3nLzPEb76QmA5LPYmYgXbfdyTpGG7Dxe1DLsTjQSfUmS7kR5LbpUoeoAAQHy9j37jAeaGmdD4MHdiKaw6qZpUp",
    amount: "0.000005091",
    token: "SOL",
    recipient: "3KCKozbAaF75qEU33jtzozcJ29yJuaLJTy2jFdzUY8bT",
    invoice: "",
  },
  {
    signature:
      "338DnxUY46AQbX9g481PgN2sug9Pghe9dufEDcoznNrVbqJ18wE8PE3vJHStzLmLynAtVaDgPbXsfD4ojyXH7yit",
    amount: "0.001",
    token: "USDC",
    recipient: "75AjMdh7Gn1TLigfze541AVJGJ4TyqBEaRZk3pozfBza",
    invoice: "",
    network: "devnet",
  },
];
