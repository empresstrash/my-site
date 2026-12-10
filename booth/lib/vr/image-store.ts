import { mkdir, readFile, rm, writeFile } from "fs/promises";
import path from "path";
import { cookies } from "next/headers";
import { BlobNotFoundError, del, get, issueSignedToken, list, presignUrl } from "@vercel/blob";
import { deleteDbImage, listDbImages, readDbImage, saveDbImage } from "@/lib/vr/image-db";
import { cookieIsValid, VR_COOKIE } from "@/lib/vr/gate";
import {
  BLOB_PREFIX,
  type BoothImage,
  type ImageKind,
  MAX_IMAGE_BYTES,
  MAX_IMAGE_COUNT,
  SEAT_IMAGE_CAP,
  displayName,
  extensionFor,
  isBoothPath,
  kindFromName,
  nameFromPath,
  ownerFromPath,
  randomId,
  safeFileName,
  sniffImage,
} from "@/lib/vr/image-kind";

export type ImageMode = "file" | "blob" | "off";

type StoredImage = BoothImage & { file: string; owner?: string };

type ImageFailure = { error: string; status: number };

const root = path.join(process.cwd(), "data", "vr-images");
const filesDir = path.join(root, "files");
const manifestPath = path.join(root, "manifest.json");

let queue: Promise<unknown> = Promise.resolve();

function withLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn);
  queue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

// Vercel functions do not share a disk between your computer and the headset.
// A connected Blob store does. `next dev` keeps the files on this computer.
function databaseImages(): boolean {
  return Boolean(process.env.DATABASE_URL);
}

export function imageStorageMode(): ImageMode {
  if (databaseImages()) return "file";
  if (process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID) return "blob";
  if (process.env.VERCEL) return "off";
  return "file";
}

export async function lockedResponse(): Promise<Response | null> {
  const jar = await cookies();
  if (!cookieIsValid(jar.get(VR_COOKIE)?.value)) {
    return Response.json({ error: "The booth is locked." }, { status: 401, headers: { "cache-control": "private, no-store" } });
  }
  return null;
}

export function imageJson(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { "cache-control": "private, no-store" } });
}

function isStored(value: unknown): value is StoredImage {
  if (!value || typeof value !== "object") return false;
  const item = value as StoredImage;
  return (
    typeof item.id === "string" &&
    /^[a-f0-9]{16}$/.test(item.id) &&
    typeof item.name === "string" &&
    (item.contentType === "image/png" || item.contentType === "image/jpeg" || item.contentType === "image/gif") &&
    typeof item.bytes === "number" &&
    typeof item.at === "number" &&
    item.file === `${item.id}.${extensionFor(item.contentType)}`
  );
}

async function readManifest(): Promise<StoredImage[]> {
  try {
    const parsed = JSON.parse(await readFile(manifestPath, "utf8")) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isStored);
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") return [];
    throw error;
  }
}

async function writeManifest(images: StoredImage[]): Promise<void> {
  await mkdir(root, { recursive: true });
  await writeFile(manifestPath, JSON.stringify(images));
}

function encodePathId(pathname: string): string {
  return Buffer.from(pathname, "utf8").toString("base64url");
}

function decodePathId(id: string): string | null {
  if (!/^[A-Za-z0-9_-]{8,256}$/.test(id)) return null;
  const pathname = Buffer.from(id, "base64url").toString("utf8");
  return isBoothPath(pathname) ? pathname : null;
}

function toPublic(image: StoredImage, seat: string): BoothImage {
  return {
    id: image.id,
    name: image.name,
    contentType: image.contentType,
    bytes: image.bytes,
    at: image.at,
    mine: Boolean(seat) && image.owner === seat,
  };
}

export async function listLocalImages(seat: string): Promise<BoothImage[]> {
  if (!/^[a-f0-9]{32}$/.test(seat)) return [];
  if (databaseImages()) return listDbImages(seat);
  const images = await readManifest();
  return images
    .filter((image) => image.owner === seat)
    .map((image) => toPublic(image, seat))
    .sort((a, b) => b.at - a.at);
}

export async function saveLocalImage(originalName: string, bytes: Uint8Array, seat: string): Promise<BoothImage | ImageFailure> {
  if (bytes.byteLength === 0) return { error: "That file is empty.", status: 400 };
  if (bytes.byteLength > MAX_IMAGE_BYTES) return { error: "That file is over 20 MB.", status: 413 };
  const kind = sniffImage(bytes);
  if (!kind) return { error: "Use a png, jpg, or gif.", status: 400 };
  if (databaseImages()) {
    const stored: BoothImage = {
      id: randomId(),
      name: displayName(originalName, kind),
      contentType: kind,
      bytes: bytes.byteLength,
      at: Date.now(),
    };
    try {
      await saveDbImage(stored, bytes, seat);
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (message.startsWith("Remove an image") || message.startsWith("This seat holds")) return { error: message, status: 409 };
      throw error;
    }
    return stored;
  }
  return withLock(async () => {
    if (!/^[a-f0-9]{32}$/.test(seat)) return { error: "The booth is locked.", status: 401 };
    const images = await readManifest();
    if (images.filter((image) => image.owner === seat).length >= SEAT_IMAGE_CAP) {
      return { error: "This seat holds 8 images.", status: 409 };
    }
    if (images.length >= MAX_IMAGE_COUNT) return { error: "Remove an image first. This tab holds 40.", status: 409 };
    const id = randomId();
    const file = `${id}.${extensionFor(kind)}`;
    const stored: StoredImage = {
      id,
      name: displayName(originalName, kind),
      contentType: kind,
      bytes: bytes.byteLength,
      at: Date.now(),
      file,
      owner: seat,
    };
    await mkdir(filesDir, { recursive: true });
    await writeFile(path.join(filesDir, file), Buffer.from(bytes));
    try {
      await writeManifest([stored, ...images]);
    } catch (error) {
      await rm(path.join(filesDir, file), { force: true });
      throw error;
    }
    return toPublic(stored, seat);
  });
}

export async function readLocalImage(id: string, seat: string): Promise<{ image: StoredImage; bytes: Buffer } | null> {
  if (!/^[a-f0-9]{32}$/.test(seat)) return null;
  if (databaseImages()) {
    const found = await readDbImage(id, seat);
    if (!found) return null;
    return {
      image: {
        id,
        name: id,
        contentType: found.contentType,
        bytes: found.bytes.byteLength,
        at: 0,
        file: `${id}.${extensionFor(found.contentType)}`,
      },
      bytes: found.bytes,
    };
  }
  if (!/^[a-f0-9]{16}$/.test(id)) return null;
  const images = await readManifest();
  const image = images.find((item) => item.id === id && item.owner === seat);
  if (!image) return null;
  try {
    const bytes = await readFile(path.join(filesDir, image.file));
    return { image, bytes };
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") return null;
    throw error;
  }
}

export async function deleteLocalImage(id: string, seat: string): Promise<"ok" | "missing" | "forbidden"> {
  if (databaseImages()) return deleteDbImage(id, seat);
  if (!/^[a-f0-9]{16}$/.test(id) || !/^[a-f0-9]{32}$/.test(seat)) return "missing";
  return withLock(async () => {
    const images = await readManifest();
    const image = images.find((item) => item.id === id);
    if (!image) return "missing";
    if (!image.owner || image.owner !== seat) return "forbidden";
    await writeManifest(images.filter((item) => item.id !== id));
    await rm(path.join(filesDir, image.file), { force: true });
    return "ok";
  });
}

export function fileResponse(bytes: Buffer, kind: ImageKind): Response {
  return new Response(new Uint8Array(bytes), {
    headers: imageHeaders(kind, bytes.byteLength),
  });
}

function imageHeaders(kind: ImageKind, bytes: number): HeadersInit {
  return {
    "content-type": kind,
    "content-length": String(bytes),
    "cache-control": "private, no-store",
    "x-content-type-options": "nosniff",
  };
}



async function collectBlobImages(seatHolder = ""): Promise<BoothImage[]> {
  const images: BoothImage[] = [];
  let cursor: string | undefined;
  do {
    const page = await list({ prefix: BLOB_PREFIX, cursor, limit: 100 });
    for (const blob of page.blobs) {
      if (!isBoothPath(blob.pathname)) continue;
      const kind = kindFromName(blob.pathname);
      if (!kind) continue;
      const owner = ownerFromPath(blob.pathname);
      images.push({
        id: encodePathId(blob.pathname),
        name: nameFromPath(blob.pathname),
        contentType: kind,
        bytes: blob.size,
        at: blob.uploadedAt.getTime(),
        mine: Boolean(owner) && owner === seatHolder,
      });
    }
    cursor = page.hasMore && page.cursor ? page.cursor : undefined;
  } while (cursor && images.length < 200);
  return images.sort((a, b) => b.at - a.at);
}

export async function listBlobImages(seat: string): Promise<BoothImage[]> {
  if (!/^[a-f0-9]{32}$/.test(seat)) return [];
  return (await collectBlobImages(seat)).filter((image) => image.mine).slice(0, MAX_IMAGE_COUNT);
}

export async function prepareBlobUpload(seat: string, originalName: string) {
  if (!/^[a-f0-9]{32}$/.test(seat)) throw new Error("The booth is locked.");
  const filename = safeFileName(originalName);
  const kind = filename ? kindFromName(filename) : null;
  if (!kind || !filename) throw new Error("Use a png, jpg, or gif.");
  const existing = await collectBlobImages(seat);
  if (existing.filter((image) => image.mine).length >= SEAT_IMAGE_CAP) {
    throw new Error("This seat holds 8 images.");
  }
  if (existing.length >= MAX_IMAGE_COUNT) {
    throw new Error("Remove an image first. This tab holds 40.");
  }
  const pathname = `${BLOB_PREFIX}${seat}/${randomId()}-${filename}`;
  const validUntil = Date.now() + 10 * 60 * 1000;
  const token = await issueSignedToken({
    pathname,
    operations: ["put"],
    allowedContentTypes: [kind],
    maximumSizeInBytes: MAX_IMAGE_BYTES,
    validUntil,
  });
  return {
    pathname,
    token,
    urlOptions: {
      allowedContentTypes: [kind],
      maximumSizeInBytes: MAX_IMAGE_BYTES,
      addRandomSuffix: false,
      allowOverwrite: false,
    },
  };
}

export async function openImage(id: string, seat: string): Promise<Response> {
  if (!/^[a-f0-9]{32}$/.test(seat)) return imageJson({ error: "The booth is locked." }, 401);
  const mode = imageStorageMode();
  if (mode === "file") {
    const found = await readLocalImage(id, seat);
    if (!found) return imageJson({ error: "That image is gone." }, 404);
    return fileResponse(found.bytes, found.image.contentType);
  }
  if (mode !== "blob") return imageJson({ error: "That image is gone." }, 404);
  const pathname = decodePathId(id);
  const kind = pathname ? kindFromName(pathname) : null;
  if (!pathname || !kind || ownerFromPath(pathname) !== seat) return imageJson({ error: "That image is gone." }, 404);
  let result;
  try {
    result = await get(pathname, { access: "private" });
  } catch (error) {
    if (error instanceof BlobNotFoundError) return imageJson({ error: "That image is gone." }, 404);
    throw error;
  }
  if (!result || result.statusCode !== 200 || !result.stream) return imageJson({ error: "That image is gone." }, 404);
  return new Response(result.stream, {
    headers: imageHeaders(kind, result.blob.size),
  });
}

export async function deleteBlobImage(id: string, seat: string): Promise<"ok" | "missing" | "forbidden"> {
  const pathname = decodePathId(id);
  if (!pathname || !/^[a-f0-9]{32}$/.test(seat)) return "missing";
  const owner = ownerFromPath(pathname);
  if (!owner || owner !== seat) return "forbidden";
  try {
    await del(pathname);
  } catch (error) {
    if (error instanceof BlobNotFoundError) return "missing";
    throw error;
  }
  return "ok";
}
