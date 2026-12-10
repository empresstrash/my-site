import { Pool } from "pg";
import { SEAT_IMAGE_CAP, type BoothImage, type ImageKind } from "@/lib/vr/image-kind";

let pool: Pool | null = null;
let ready: Promise<void> | null = null;

function db(): Pool {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("database");
  pool ??= new Pool({ connectionString, max: 1 });
  return pool;
}

async function ensure(): Promise<void> {
  ready ??= db()
    .query(
      `create table if not exists booth_images (
        id text primary key,
        name text not null,
        content_type text not null,
        bytes integer not null,
        at bigint not null,
        data bytea not null,
        owner text not null default ''
      )`,
    )
    .then(() => db().query("alter table booth_images add column if not exists owner text not null default ''"))
    .then(() => undefined);
  await ready;
}

export async function listDbImages(seat: string): Promise<BoothImage[]> {
  if (!/^[a-f0-9]{32}$/.test(seat)) return [];
  await ensure();
  const result = await db().query<{ id: string; name: string; content_type: ImageKind; bytes: number; at: string; owner: string }>(
    "select id, name, content_type, bytes, at, owner from booth_images where owner = $1 order by at desc limit 40",
    [seat],
  );
  return result.rows.map((row) => ({
    id: row.id,
    name: row.name,
    contentType: row.content_type,
    bytes: row.bytes,
    at: Number(row.at),
    mine: Boolean(seat) && row.owner === seat,
  }));
}

export async function saveDbImage(image: BoothImage, bytes: Uint8Array, owner: string): Promise<void> {
  await ensure();
  const count = await db().query<{ n: string; mine: string }>(
    "select count(*)::text as n, count(*) filter (where owner = $1)::text as mine from booth_images",
    [owner],
  );
  if (Number(count.rows[0]?.mine ?? 0) >= SEAT_IMAGE_CAP) {
    throw new Error("This seat holds 8 images.");
  }
  if (Number(count.rows[0]?.n ?? 0) >= 40) {
    throw new Error("Remove an image first. This tab holds 40.");
  }
  await db().query(
    "insert into booth_images (id, name, content_type, bytes, at, data, owner) values ($1, $2, $3, $4, $5, $6, $7)",
    [image.id, image.name, image.contentType, image.bytes, image.at, Buffer.from(bytes), owner],
  );
}

export async function readDbImage(id: string, owner: string): Promise<{ contentType: ImageKind; bytes: Buffer } | null> {
  if (!/^[a-f0-9]{16}$/.test(id) || !/^[a-f0-9]{32}$/.test(owner)) return null;
  await ensure();
  const result = await db().query<{ content_type: ImageKind; data: Buffer }>(
    "select content_type, data from booth_images where id = $1 and owner = $2",
    [id, owner],
  );
  const row = result.rows[0];
  if (!row) return null;
  return { contentType: row.content_type, bytes: row.data };
}

export async function deleteDbImage(id: string, owner: string): Promise<"ok" | "missing" | "forbidden"> {
  if (!/^[a-f0-9]{16}$/.test(id) || !/^[a-f0-9]{32}$/.test(owner)) return "missing";
  await ensure();
  const found = await db().query<{ owner: string }>("select owner from booth_images where id = $1", [id]);
  const row = found.rows[0];
  if (!row) return "missing";
  if (!row.owner || row.owner !== owner) return "forbidden";
  await db().query("delete from booth_images where id = $1 and owner = $2", [id, owner]);
  return "ok";
}
