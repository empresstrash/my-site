import type { GalleryChain, GalleryPlatform } from "../galleries";
import {
  fetchIpfsJson,
  gatewayUrls,
  isStoredUri,
  kindFrom,
  mapPool,
  pickFromMetadata,
} from "../media";
import { editionCopy, type GalleryWork, type WorkKind } from "../types";

const ALCHEMY_HOST: Partial<Record<GalleryChain, string>> = {
  ethereum: "eth-mainnet",
  base: "base-mainnet",
};

/**
 * SuperRare's shared contracts hold every artist. Reading one of those
 * whole would pull other people's work, so a gallery on them is refused
 * until it can be filtered by creator. Dedicated contracts (Fusion) are
 * read in full.
 */
const SHARED_SUPERRARE = new Set([
  "0xb932a70a57673d89f4acffbe830e8ed7f75fb9e0",
  "0x41a322b28d0ff354040e2cbc676f0320d8c8850d",
]);

type AlchemyNft = {
  tokenId?: string;
  name?: string;
  image?: {
    contentType?: string;
    originalUrl?: string;
    cachedUrl?: string | null;
    pngUrl?: string | null;
    thumbnailUrl?: string | null;
  };
  animation?: { contentType?: string; originalUrl?: string };
  raw?: {
    tokenUri?: string;
    metadata?: {
      name?: string;
      image?: string;
      image_url?: string;
      display_image_url?: string;
      animation_url?: string;
      original_image_url?: string;
      original_animation_url?: string;
    };
  };
};

function httpsUrl(value: string | null | undefined): string {
  const url = value?.trim() || "";
  return url.startsWith("https://") ? url : "";
}

/** Full Arweave files for this collection are several megabytes. Match the host only — a resized preview encodes that host in the query. */
function isArchiveFile(url: string): boolean {
  try {
    return /(?:^|\.)(?:turbo-gateway\.com|arweave\.net|g8way\.io|ar-io\.net)$/i.test(new URL(url).hostname);
  } catch {
    return false;
  }
}

function resizedArchive(url: string): string | null {
  if (!isArchiveFile(url)) return null;
  try {
    const parsed = new URL(url);
    const target = `${parsed.hostname}${parsed.pathname}`;
    return `https://images.weserv.nl/?url=${encodeURIComponent(target)}&w=1200&output=webp&q=72&we`;
  } catch {
    return null;
  }
}

function alchemyKey(): string {
  return process.env.ALCHEMY_API_KEY || "demo";
}

function normalizeTokenId(raw: string): string {
  const value = raw.trim();
  if (value.startsWith("0x")) return BigInt(value).toString(10);
  return value;
}

export function listingUrl(
  platform: GalleryPlatform,
  chain: GalleryChain,
  contract: string,
  tokenId: string,
): string {
  if (platform === "superrare") {
    return `https://superrare.com/artwork/eth/${contract}/${tokenId}`;
  }
  if (platform === "manifold") {
    const slug = chain === "base" ? "base" : "ethereum";
    return `https://opensea.io/item/${slug}/${contract}/${tokenId}`;
  }
  if (platform === "transient") {
    const chainId = chain === "base" ? "8453" : "1";
    return `https://www.transient.xyz/token/${chainId}/${contract}/${tokenId}`;
  }
  if (platform === "ord") {
    return `https://ord.net/inscription/${tokenId}`;
  }
  return `https://objkt.com/tokens/${contract}/${tokenId}`;
}

function fallbackFromAlchemy(nft: AlchemyNft): {
  uri: string;
  mime: string;
  poster: string | null;
} | null {
  const meta = nft.raw?.metadata;
  const animationUri = meta?.original_animation_url || "";
  const imageUri = meta?.original_image_url || (isStoredUri(meta?.image) ? meta?.image || "" : "");
  const animationType = nft.animation?.contentType || "";
  const imageType = nft.image?.contentType || "";
  const animationKind = animationUri ? kindFrom(animationType, animationUri) : null;

  if (animationUri && isStoredUri(animationUri) && animationKind && animationKind !== "html") {
    return {
      uri: animationUri,
      mime: animationType,
      poster: imageUri && isStoredUri(imageUri) && imageUri !== animationUri ? imageUri : null,
    };
  }
  if (imageUri && isStoredUri(imageUri)) {
    return { uri: imageUri, mime: imageType, poster: null };
  }
  return null;
}

async function resolveNft(
  nft: AlchemyNft,
  platform: GalleryPlatform,
  chain: GalleryChain,
  contract: string,
): Promise<GalleryWork | null> {
  const rawId = nft.tokenId || "";
  if (!rawId) return null;
  const tokenId = normalizeTokenId(rawId);
  const tokenUri = nft.raw?.tokenUri || "";
  const listed = nft.raw?.metadata;
  const alreadyKnown = Boolean(
    httpsUrl(nft.image?.cachedUrl) ||
    httpsUrl(nft.image?.thumbnailUrl) ||
    httpsUrl(listed?.display_image_url) ||
    httpsUrl(listed?.original_image_url) ||
    (isStoredUri(listed?.image) ? listed?.image : ""),
  );
  const meta = !alreadyKnown && tokenUri && isStoredUri(tokenUri) ? await fetchIpfsJson(tokenUri) : null;
  const picked = meta ? pickFromMetadata(meta) : null;
  const fallback = picked ? null : fallbackFromAlchemy(nft);
  const uri = picked?.uri || fallback?.uri || "";
  const mime = picked?.mime || fallback?.mime || "";
  const kind = uri ? kindFrom(mime, uri) : "image";
  if (kind === "html") return null;
  const archives = uri ? gatewayUrls(uri) : [];
  const preview = archives.map(resizedArchive).find((url): url is string => Boolean(url)) || "";
  const fast = [
    nft.image?.cachedUrl,
    listed?.display_image_url,
    listed?.image_url,
    preview,
    nft.image?.thumbnailUrl,
  ].map(httpsUrl).filter((url) => url && !isArchiveFile(url));
  const urls = [...new Set([...fast, ...archives])];
  if (!urls.length) return null;

  const name =
    picked?.name ||
    nft.raw?.metadata?.name?.trim() ||
    nft.name?.trim() ||
    `#${tokenId}`;

  return {
    tokenId,
    name,
    url: listingUrl(platform, chain, contract, tokenId),
    kind: kind as WorkKind,
    urls,
    poster: gatewayUrls(picked?.poster || fallback?.poster),
    width: picked?.width ?? null,
    height: picked?.height ?? null,
    forSale: false,
    price: null,
    edition: editionCopy(1, false),
  };
}

async function fetchAlchemyPage(
  chain: GalleryChain,
  contract: string,
  pageKey?: string,
): Promise<{ nfts: AlchemyNft[]; pageKey?: string }> {
  const host = ALCHEMY_HOST[chain];
  if (!host) throw new Error(`No NFT index for ${chain}.`);
  const url = new URL(`https://${host}.g.alchemy.com/nft/v3/${alchemyKey()}/getNFTsForContract`);
  url.searchParams.set("contractAddress", contract);
  url.searchParams.set("withMetadata", "true");
  url.searchParams.set("limit", "100");
  if (pageKey) url.searchParams.set("pageKey", pageKey);
  const res = await fetch(url, { next: { revalidate: 3600 }, signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`alchemy HTTP ${res.status}`);
  const json = (await res.json()) as { nfts?: AlchemyNft[]; pageKey?: string };
  return { nfts: json.nfts ?? [], pageKey: json.pageKey };
}

export async function fetchEvmContract(
  platform: GalleryPlatform,
  chain: GalleryChain,
  contract: string,
): Promise<GalleryWork[]> {
  const normalized = contract.toLowerCase();
  if (platform === "superrare" && SHARED_SUPERRARE.has(normalized)) {
    throw new Error(
      "This SuperRare contract is shared with other artists. Use the dedicated collection contract.",
    );
  }

  const nfts: AlchemyNft[] = [];
  let pageKey: string | undefined;
  for (let page = 0; page < 8; page += 1) {
    const batch = await fetchAlchemyPage(chain, contract, pageKey);
    nfts.push(...batch.nfts);
    pageKey = batch.pageKey;
    if (!pageKey) break;
  }

  const works = await mapPool(nfts, 8, (nft) => resolveNft(nft, platform, chain, contract));
  return works
    .filter((work): work is GalleryWork => work !== null)
    .sort((a, b) => Number(b.tokenId) - Number(a.tokenId));
}
