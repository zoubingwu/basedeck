import { readFile } from "node:fs/promises";

const RELEASE_SYNC_URL = "https://basedeck.app/api/internal/releases/sync";
const RELEASE_SYNC_SECRET =
  "17ad4336c46661ac68111173e875187327d9659a13b194bf22bab292a6fec202";

async function readPayload(filePath) {
  if (filePath) {
    const raw = await readFile(filePath, "utf8");
    return JSON.parse(raw);
  }

  const chunks = [];
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.from(chunk));
  }

  if (chunks.length === 0) {
    throw new Error("Missing release payload. Pass a JSON file path or pipe JSON to stdin.");
  }

  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

function toRequestBody(payload) {
  if (Array.isArray(payload)) {
    return { releases: payload };
  }

  if (payload && Array.isArray(payload.releases)) {
    return payload;
  }

  return { releases: [payload] };
}

async function main() {
  const payload = await readPayload(process.argv[2]);

  const response = await fetch(RELEASE_SYNC_URL, {
    method: "POST",
    headers: {
      authorization: `Bearer ${RELEASE_SYNC_SECRET}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(toRequestBody(payload)),
  });

  const text = await response.text();
  if (!response.ok) {
    throw new Error(`Release sync failed with ${response.status}: ${text}`);
  }

  process.stdout.write(`${text}\n`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
