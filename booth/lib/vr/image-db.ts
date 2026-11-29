import { Pool } from "pg";
import type { BoothImage, ImageKind } from "@/lib/vr/image-kind";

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
        data bytea not null
      )`,
    )
    .then(() => undefined);
  await ready;
}

export async function listDbImages(): Promise<BoothImage[]> {
  await ensure();
  const result = await db().query<{ id: string; name: string; content_type: ImageKind; bytes: number; at: string }>(
    "select id, name, content_type, bytes, at from booth_images order by at desc limit 40",
  );
  return result.rows.map((row) => ({
    id: row.id,
    name: row.name,
    contentType: row.content_type,
    bytes: row.bytes,
    at: Number(row.at),
  }));
}

export async function saveDbImage(image: BoothImage, bytes: Uint8Array): Promise<void> {
  await ensure();
  const count = await db().query<{ n: string }>("select count(*)::text as n from booth_images");
  if (Number(count.rows[0]?.n ?? 0) >= 40) {
    throw new Error("Remove an image first. This tab holds 40.");
  }
  await db().query(
    "insert into booth_images (id, name, content_type, bytes, at, data) values ($1, $2, $3, $4, $5, $6)",
    [image.id, image.name, image.contentType, image.bytes, image.at, Buffer.from(bytes)],
  );
}

export async function readDbImage(id: string): Promise<{ contentType: ImageKind; bytes: Buffer } | null> {
  if (!/^[a-f0-9]{16}$/.test(id)) return null;
  await ensure();
  const result = await db().query<{ content_type: ImageKind; data: Buffer }>(
    "select content_type, data from booth_images where id = $1",
    [id],
  );
  const row = result.rows[0];
  if (!row) return null;
  return { contentType: row.content_type, bytes: row.data };
}

export async function deleteDbImage(id: string): Promise<boolean> {
  if (!/^[a-f0-9]{16}$/.test(id)) return false;
  await ensure();
  const result = await db().query("delete from booth_images where id = $1", [id]);
  return (result.rowCount ?? 0) > 0;
}
