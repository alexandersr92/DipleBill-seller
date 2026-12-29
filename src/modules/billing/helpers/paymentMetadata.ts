/** Older records used paid_nio/paid_usd; POS now writes paid_in_nio/paid_in_usd. */
export function cashReceived(metadata: {
  paid_in_nio?: number | string | null;
  paid_in_usd?: number | string | null;
  paid_nio?: number | string | null;
  paid_usd?: number | string | null;
}) {
  return {
    nio: Number(metadata.paid_in_nio ?? metadata.paid_nio ?? 0),
    usd: Number(metadata.paid_in_usd ?? metadata.paid_usd ?? 0)
  };
}
