import {
  HOLDERS_PAGE,
  HOLDERS_QUERY,
  TOKEN_QUERY,
  mapToken,
  type ObjktHolder,
  type ObjktTokenInfo,
  type RawToken,
} from "./client";

const OBJKT_GRAPHQL = "https://data.objkt.com/v3/graphql";

/** Holder lists are read at the moment someone runs the airdrop, not from the gallery cache. */
export async function objktGraphqlFresh<T>(
  query: string,
  variables?: Record<string, unknown>,
): Promise<T> {
  const res = await fetch(OBJKT_GRAPHQL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    },
    body: JSON.stringify({ query, variables }),
    cache: "no-store",
  });

  if (!res.ok) throw new Error(`objkt API HTTP ${res.status}`);

  const json = (await res.json()) as {
    data?: T;
    errors?: Array<{ message: string }>;
  };
  if (json.errors?.length) throw new Error(json.errors.map((error) => error.message).join("; "));
  if (!json.data) throw new Error("objkt API returned no data");
  return json.data;
}

export async function fetchTokenInfo(
  faOrPath: string,
  tokenId: string,
): Promise<ObjktTokenInfo | null> {
  const data = await objktGraphqlFresh<{
    by_contract: RawToken[];
    by_path: RawToken[];
  }>(TOKEN_QUERY, { fa: faOrPath, tokenId });
  const raw = data.by_contract[0] ?? data.by_path[0];
  return raw ? mapToken(raw) : null;
}

export async function fetchTokenWithHolders(
  faOrPath: string,
  tokenId: string,
): Promise<{ token: ObjktTokenInfo; holders: ObjktHolder[] } | null> {
  const allHolders: ObjktHolder[] = [];
  let token: ObjktTokenInfo | null = null;
  let offset = 0;

  for (;;) {
    const data = await objktGraphqlFresh<{
      token: Array<
        RawToken & {
          holders: Array<{
            holder_address: string;
            quantity: string | number;
            holder: { alias: string | null } | null;
          }>;
        }
      >;
    }>(HOLDERS_QUERY, { fa: faOrPath, tokenId, limit: HOLDERS_PAGE, offset });

    const row = data.token[0];
    if (!row) return null;
    if (!token) token = mapToken(row);

    const page = row.holders.map((holder) => ({
      address: holder.holder_address,
      quantity: Math.max(0, Math.floor(Number(holder.quantity))),
      alias: holder.holder?.alias ?? null,
    }));
    allHolders.push(...page.filter((holder) => holder.quantity > 0));
    if (page.length < HOLDERS_PAGE) break;
    offset += HOLDERS_PAGE;
  }

  return { token, holders: allHolders };
}
