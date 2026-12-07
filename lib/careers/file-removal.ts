/** Removes a File from file-storage. An already absent File counts as removed, so a retry is safe. */
export type FileRemoval = { remove(fileId: string): Promise<void> };

export function gatewayFileRemoval({
  baseUrl = process.env.API_GATEWAY_URL,
  callerKey = process.env.API_GATEWAY_CALLER_KEY,
  fetch: send = fetch,
}: { baseUrl?: string; callerKey?: string; fetch?: typeof fetch } = {}): FileRemoval {
  return {
    async remove(fileId) {
      if (!baseUrl || !callerKey) throw new Error("File removal is not configured.");
      const response = await send(`${baseUrl.replace(/\/$/, "")}/files/${encodeURIComponent(fileId)}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${callerKey}` },
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok && response.status !== 404) throw new Error(`File removal failed (HTTP ${response.status}).`);
    },
  };
}
