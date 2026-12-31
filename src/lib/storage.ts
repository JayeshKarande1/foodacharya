export const MAX_FILE_BYTES = 10 * 1024 * 1024; // 10 MB
export const CHUNK_SIZE = 512 * 1024; // 512 KB per D1 BLOB row

function normalizeChunkData(raw: unknown): Uint8Array {
  if (raw instanceof Uint8Array) {
    return raw;
  }
  if (raw instanceof ArrayBuffer) {
    return new Uint8Array(raw);
  }
  if (Array.isArray(raw)) {
    return new Uint8Array(raw);
  }
  if (ArrayBuffer.isView(raw)) {
    return new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
  }
  throw new Error('Unexpected chunk data type from D1');
}

export async function putFile(
  db: D1Database,
  itemId: string,
  bytes: Uint8Array
): Promise<void> {
  const statements: D1PreparedStatement[] = [];
  let chunkIndex = 0;
  for (let offset = 0; offset < bytes.byteLength; offset += CHUNK_SIZE) {
    const slice = bytes.subarray(offset, Math.min(offset + CHUNK_SIZE, bytes.byteLength));
    statements.push(
      db
        .prepare(
          `INSERT INTO pack_item_chunks (item_id, chunk_index, data) VALUES (?, ?, ?)`
        )
        .bind(itemId, chunkIndex, slice)
    );
    chunkIndex += 1;
  }

  if (statements.length > 0) {
    await db.batch(statements);
  }
}

export async function getFileStream(
  db: D1Database,
  itemId: string
): Promise<ReadableStream<Uint8Array> | null> {
  const countRow = await db
    .prepare(`SELECT COUNT(*) AS cnt FROM pack_item_chunks WHERE item_id = ?`)
    .bind(itemId)
    .first<{ cnt: number }>();

  const totalChunks = Number(countRow?.cnt ?? 0);
  if (totalChunks <= 0) {
    return null;
  }

  let nextIndex = 0;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (nextIndex >= totalChunks) {
        controller.close();
        return;
      }

      // Read several chunks per query so large presentations fit the Worker request budget.
      const {results} = await db.prepare(
        'SELECT chunk_index,data FROM pack_item_chunks WHERE item_id=? AND chunk_index>=? ORDER BY chunk_index LIMIT 3'
      ).bind(itemId,nextIndex).all<{chunk_index:number;data:unknown}>();
      if (!results.length) throw new Error('Missing file chunks');
      for (const row of results) {
        if (row.chunk_index !== nextIndex) throw new Error('Missing file chunk');
        controller.enqueue(normalizeChunkData(row.data));
        nextIndex++;
      }
    },
  });
}

export async function deleteFile(db: D1Database, itemId: string): Promise<void> {
  await db.prepare(`DELETE FROM pack_item_chunks WHERE item_id = ?`).bind(itemId).run();
}
