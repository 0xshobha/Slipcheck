import { z } from "zod";

const detail = z.object({
  success: z.literal(true),
  data: z.object({
    tx_hash: z.string().min(1),
    block_id: z.int(),
    block_time: z.int(),
    status: z.int(),
    fee: z.int(),
    signer: z.array(z.string()).nonempty(),
  }),
});

export async function crossCheck(
  signature: string,
  tx: {
    slot: number;
    blockTime: number | null;
    meta: { fee: number };
    transaction: { message: { accountKeys: { pubkey: string }[] } };
  },
  token: string,
  transport = fetch,
) {
  const url = new URL("https://pro-api.solscan.io/v2.0/transaction/detail");
  url.searchParams.set("tx", signature);
  try {
    const response = await transport(url, {
      headers: { token, accept: "application/json" },
      redirect: "error",
      signal: AbortSignal.timeout(3200),
    });
    if (!response.ok) return "unavailable";
    const record = detail.safeParse(await response.json());
    if (!record.success) return "unavailable";
    const { data } = record.data;
    const payer = tx.transaction.message.accountKeys[0]?.pubkey;
    if (
      data.tx_hash !== signature ||
      data.status !== 1 ||
      data.block_id !== tx.slot ||
      data.block_time !== tx.blockTime ||
      data.fee !== tx.meta.fee ||
      !payer ||
      !data.signer.includes(payer)
    )
      return "conflict";
    return "confirmed";
  } catch {
    return "unavailable";
  }
}
